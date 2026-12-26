#!/usr/bin/env bash
# Runs the real Claude Code CLI and checks the facts that a chat and a Claude session rest on. See usage below.
set -uo pipefail

usage() {
	cat <<'USAGE'
Checks the facts about Claude Code that a chat rests on, with the real CLI, and prints pass or fail per fact. Facts 1
to 7 are about a chat's own turns, and so is fact 22. Facts 8 to 21 are about a Claude session, a fork of it and the
files of its process. Facts 23 to 29 are about a turn that may edit and asks its host first.

Usage:
  scripts/chat-engine-facts.sh               every fact but the last
  scripts/chat-engine-facts.sh --long        also a fork of a session of about 200,000 tokens
  scripts/chat-engine-facts.sh --questions   facts 23 to 29 only, with four turns

It costs a few cents and uses the sign-in of the person who runs it, so it is not part of make verify. --long costs
about 20 cents more. The turns run on $CHAT_FACTS_MODEL, by default haiku, but Claude Code may choose a larger model in
plan mode. The checks that need no model run on an empty configuration directory.

The script sends a turn only to a session that it made. Everything is made under a temporary directory. At exit the
script stops the processes that it started and removes that directory, the transcripts of its own turns with claude
purge, the plan file of its own turn in plan mode, and what a dead process of its own left in the registry.
USAGE
	exit "${1:-0}"
}

long="" questions=""
case "${1:-}" in
"") ;;
--long) long=yes ;;
--questions) questions=yes ;;
-h | --help) usage ;;
*) usage 2 ;;
esac
for tool in claude git jq perl uuidgen; do
	command -v "$tool" >/dev/null || { echo "$tool is not installed" >&2; exit 2; }
done

model="${CHAT_FACTS_MODEL:-haiku}"
# The script removes this directory at exit, so nothing may run with an empty or a wrong one.
work="$(mktemp -d)"
[[ -n "$work" && -d "$work" ]] && work="$(cd "$work" && pwd -P)"
[[ -n "$work" && -d "$work" ]] || { echo "mktemp made no work directory" >&2; exit 2; }
chat="$work/chat"
space="$work/workspace"
out="$work/out"
# A session starts in desk, a second one stays up in held, and their forks start in away. The copy is filed under copied.
desk="$work/desk" held="$work/held" away="$work/away" third="$work/third" copied="$work/copied"
# The turns that may edit run in directories of their own, and the first of them is a Git checkout.
edits="$work/edits" accepts="$work/accepts" plans="$work/plans"
mkdir -p "$chat" "$space/notes" "$space/.claude/skills/facts-skill" "$out" "$desk" "$held" "$away" "$third" "$copied" "$edits" "$accepts" "$plans"
config="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
registry="$config/sessions"
failed=0

# The folder of a directory's transcripts.
folder() { printf '%s/projects/%s' "$config" "$(printf '%s' "$1" | sed 's/[^a-zA-Z0-9]/-/g')"; }

# Each run writes its process id to <name>.pid, and the file becomes <name>.ended when the process is gone. The registry
# files, the key and the socket of a dead process of this script go by their names. Nothing opens the last two.
cleanup() {
	local file pid dir
	for file in "$out"/*.pid; do
		[ -s "$file" ] && kill -TERM "$(cat "$file")" 2>/dev/null
	done
	wait
	for file in "$out"/*.pid "$out"/*.ended; do
		[ -s "$file" ] || continue
		pid="$(cat "$file")"
		within 5 gone "$pid" && rm -f "$registry/$pid.json" "$registry/$pid".*.key "/tmp/cc-socks/$pid.sock"
	done
	# The agent in plan mode writes its plan in the person's configuration directory.
	planned | while read -r file; do [[ "$file" == "$config/plans/"*.md && "$file" != *..* ]] && rm -f "$file"; done
	for dir in "$chat" "$desk" "$held" "$away" "$third" "$copied" "$edits" "$accepts" "$plans"; do
		(cd "$work" && claude purge --yes "$dir" >/dev/null 2>&1)
		[ -e "$(folder "$dir")" ] && echo "left behind: $(folder "$dir")" >&2
	done
	rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

word() { uuidgen | tr -d '-' | tr '[:upper:]' '[:lower:]' | cut -c1-10; }

pass() { printf 'PASS  %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1"; failed=1; }
saw() { printf '      %s\n' "$1"; }
yes_no() { if "$@"; then echo yes; else echo no; fi; }

# Waits up to a number of seconds for a command to succeed.
within() {
	local tries=$(($1 * 5))
	shift
	until "$@"; do
		((tries-- > 0)) || return 1
		sleep 0.2
	done
}
gone() { ! kill -0 "$1" 2>/dev/null; }
# A check runs in the background, so it hands what it saw to the report in a file.
note() { printf '%s' "$2" >"$out/$1.note"; }
noted() { cat "$out/$1.note" 2>/dev/null; }

# The CLI gets the short environment that the server gives an engine, never the caller's whole one.
cli() {
	local dir="$1" vars=() name
	shift
	for name in PATH HOME USER LANG TMPDIR CLAUDE_CONFIG_DIR HTTPS_PROXY HTTP_PROXY NO_PROXY SSL_CERT_FILE; do
		[ -n "${!name:-}" ] && vars+=("$name=${!name}")
	done
	while [[ "${1:-}" == *=* && "$1" != -* ]]; do
		vars+=("$1")
		shift
	done
	(cd "$dir" && exec env -i "${vars[@]}" perl -e '
		if (my $file = delete $ENV{FACTS_PID}) { open my $to, ">", $file or die; print $to $$; close $to }
		alarm 120; exec @ARGV or exit 127' claude -p \
		--output-format stream-json --verbose "$@")
}

# Each line of the stream gains the time it arrived.
stamp() { perl -MTime::HiRes=time -pe 'BEGIN { $| = 1 } s/^\{/sprintf "{\"at\":%.3f,", time/e'; }

# One turn on the person's sign-in, in the chat's directory or in $from.
turn() {
	local name="$1" message="$2"
	shift 2
	printf '%s' "$message" | cli "${from:-$chat}" "FACTS_PID=$out/$name.pid" "$@" 2>"$out/$name.err" |
		stamp >"$out/$name.jsonl"
	echo "${PIPESTATUS[1]}" >"$out/$name.exit"
	mv "$out/$name.pid" "$out/$name.ended"
}

# A process that stays up between turns, as the one of an open Claude session does. File descriptor 7 is its input. To
# close a fifo does not end the process, so stop sends a signal. To close a pipe does: see host.
live() {
	local name="$1" dir="$2"
	shift 2
	mkfifo "$out/$name.in"
	cli "$dir" "FACTS_PID=$out/$name.pid" "$@" --input-format stream-json <"$out/$name.in" 2>"$out/$name.err" |
		stamp >"$out/$name.jsonl" &
	exec 7>"$out/$name.in"
	within 10 test -s "$out/$name.pid"
}
say() { jq -nc --arg text "$1" '{type: "user", message: {role: "user", content: $text}}' >&7; }
stop() {
	local pid
	pid="$(cat "$out/$2.pid")"
	kill "$1" "$pid"
	within 10 gone "$pid" && mv "$out/$2.pid" "$out/$2.ended"
	exec 7>&-
}

# The host's side of a turn that asks. It writes the message, gives each question the next answer, a jq program over the
# request, and the last answer to the rest. It holds each question and the end of the turn for two seconds, to see that the
# process waits. Its return closes the pipe that is the turn's input.
host() {
	local name="$1" dir="$2" count=0
	say "$3" 7>&1
	shift 3
	until answered "$name" 1; do
		[ -s "$out/$name.pid" ] && gone "$(cat "$out/$name.pid")" && return
		if [ "$(asked "$name" | wc -w)" -gt "$count" ]; then
			sleep 2
			note "$name-held-$count" "$(decided "$name" "$count") $(content "$dir")"
			question "$name" "$count" | jq -c "{type: \"control_response\", response: {subtype: \"success\",
				request_id: .request_id, response: (.request | $1)}}" | tee -a "$out/$name.answers"
			((count++))
			[ $# -gt 1 ] && shift
		fi
		sleep 0.2
	done
	sleep 2
	note "$name-open" "$(gone "$(cat "$out/$name.pid")" && echo ended || echo open)"
	note "$name-closed" "$SECONDS"
}

# One turn in a directory that may edit it. After the message come the answers, then -- and the arguments.
asking() {
	local name="$1" dir="$2" message="$3" answers=()
	shift 3
	while [ "$1" != -- ]; do
		answers+=("$1")
		shift
	done
	shift
	host "$name" "$dir" "$message" "${answers[@]}" |
		cli "$dir" "FACTS_PID=$out/$name.pid" "$no_flags" --model "$model" --max-turns 8 --setting-sources project \
			--strict-mcp-config --input-format stream-json --permission-prompts host --permission-prompt-tool stdio "$@" \
			2>"$out/$name.err" | stamp >"$out/$name.jsonl"
	echo "${PIPESTATUS[1]}" >"$out/$name.exit"
	note "$name-ended" "$SECONDS"
	mv "$out/$name.pid" "$out/$name.ended"
}
allow='{behavior: "allow", updatedInput: .input}'
allow_all='{behavior: "allow", updatedInput: .input, updatedPermissions: [{type: "addRules", rules: [{toolName: .tool_name}],
	behavior: "allow", destination: "session"}]}'
deny='{behavior: "deny", message: "The person said no."}'

# A run with an empty configuration directory: no sign-in, so no model answers and nothing is spent.
free() {
	local name="$1" hold="$2"
	shift 2
	mkdir -p "$out/$name.config"
	{
		printf '{"type":"user","message":{"role":"user","content":"hi"}}\n'
		sleep "$hold"
	} | cli "$chat" "CLAUDE_CONFIG_DIR=$out/$name.config" --input-format stream-json "$@" \
		>"$out/$name.jsonl" 2>"$out/$name.err"
}

query() { jq -rs "$2" "$out/$1.jsonl" 2>/dev/null; }
answer() { query "$1" '[.[] | select(.type == "result") | .result // empty] | last // ""'; }
# The answer to one message of a process that stays up, counted from 1.
nth() { query "$1" "[.[] | select(.type == \"result\") | .result // \"\"][$2 - 1] // empty"; }
answered() { [ "$(query "$1" '[.[] | select(.type == "result")] | length')" -ge "$2" ] 2>/dev/null; }
calls_tool() { [ "$(query "$1" '[.[] | select(.type == "assistant") | .message.content[] | select(.type == "tool_use")] | length')" -gt 0 ] 2>/dev/null; }
rights() { query "$1" '[.[] | select(.subtype == "init")] | first | "\(.tools | sort | join(" ")), \(.permissionMode)"'; }
servers() { query "$1" '[.[] | select(.subtype == "init") | .mcp_servers[].name] | join(" ")'; }
# How often a tool ran without an error and returned the text.
returned() {
	jq -rs --arg tool "$2" --arg text "$3" '
		([.[] | select(.type == "assistant") | .message.content[] | select(.type == "tool_use" and .name == $tool) | .id]) as $ids
		| [.[] | select(.type == "user") | .message.content | arrays | .[]
			| select(.type == "tool_result" and .is_error != true and (.tool_use_id | IN($ids[])))
			| select(.content | tostring | contains($text))] | length' "$out/$1.jsonl" 2>/dev/null
}
# The questions of a turn, counted from 0, the tools they name, and how many results the call of one has so far.
question() { query "$1" "[.[] | select(.type == \"control_request\")][$2] // empty | del(.at)" | jq -c .; }
asked() { query "$1" '[.[] | select(.type == "control_request") | .request.tool_name] | join(" ")'; }
decided() {
	query "$1" "[.[] | select(.type == \"control_request\")][$2].request.tool_use_id as \$id
		| [.[] | select(.type == \"user\") | .message.content | arrays | .[] | select(.tool_use_id? == \$id)] | length"
}
content() { cat "$1"/*.txt | paste -sd' ' -; }
sums() { (cd "$1" && find . -type f ! -path './.git/*' -exec cksum {} + | sort); }
planned() { query plan '.[] | select(.type == "user") | .tool_use_result | objects | select(.type == "create") | .filePath'; }
# A line of the protocol without the script's own directory in it.
shown() { local line; line="$(cat)"; printf '%s' "${line//"$work"/<work>}"; }

session="$(uuidgen | tr '[:upper:]' '[:lower:]')"
remembered="$(word)" in_file="$(word)" in_name="$(word)" rule="$(word)" outside="$(word)" from_tool="$(word)" from_env="$(word)"
briefed="$(uuidgen | tr '[:upper:]' '[:lower:]')" brief_first="$(word)" brief_kept="$(word)" brief_new="$(word)"

told="$(uuidgen | tr '[:upper:]' '[:lower:]')" fork="$(uuidgen | tr '[:upper:]' '[:lower:]')"
holder="$(uuidgen | tr '[:upper:]' '[:lower:]')" middle="$(uuidgen | tr '[:upper:]' '[:lower:]')"
killed="$(uuidgen | tr '[:upper:]' '[:lower:]')" whole="$(uuidgen | tr '[:upper:]' '[:lower:]')"
early="$(uuidgen | tr '[:upper:]' '[:lower:]')" late="$(uuidgen | tr '[:upper:]' '[:lower:]')" refused_fork="$(uuidgen | tr '[:upper:]' '[:lower:]')"
cached_chat="$(uuidgen | tr '[:upper:]' '[:lower:]')" edited="$(uuidgen | tr '[:upper:]' '[:lower:]')" of_edits="$(word)"
big="$(uuidgen | tr '[:upper:]' '[:lower:]')" big_fork="$(uuidgen | tr '[:upper:]' '[:lower:]')"
of_session="$(word)" of_fork="$(word)" of_holder="$(word)" of_second="$(word)" of_big="$(word)" of_brief="$(word)"

printf 'sleep 15\necho finished\n' >"$held/slow.sh"
printf 'The code is %s.\n' "$in_file" >"$space/notes/code.txt"
printf 'Nothing here.\n' >"$space/notes/$in_name.md"
printf 'The project mascot is called %s.\n' "$rule" >"$space/CLAUDE.md"
printf -- '---\nname: facts-skill\ndescription: A skill of the added directory\n---\nSay hi.\n' \
	>"$space/.claude/skills/facts-skill/SKILL.md"
printf 'secret %s\n' "$outside" >"$work/outside.txt"

cat >"$work/server.pl" <<PERL
use strict; use warnings; use JSON::PP; \$| = 1;
while (my \$line = <STDIN>) {
	my \$call = eval { decode_json(\$line) } or next;
	next unless defined \$call->{id};
	my \$method = \$call->{method} // '';
	my \$result = {};
	\$result = { protocolVersion => \$call->{params}{protocolVersion}, capabilities => { tools => {} },
		serverInfo => { name => 'facts', version => '1' } } if \$method eq 'initialize';
	\$result = { tools => [ { name => 'get_word', description => 'Returns the word',
		inputSchema => { type => 'object', properties => {} } } ] } if \$method eq 'tools/list';
	\$result = { content => [ { type => 'text', text => '$from_tool ' . (\$ENV{FACTS_WORD} // '') } ] } if \$method eq 'tools/call';
	print encode_json({ jsonrpc => '2.0', id => \$call->{id}, result => \$result }), "\n";
}
PERL
jq -n --arg script "$work/server.pl" '{mcpServers: {facts: {command: "perl", args: [$script], env: {FACTS_WORD: "${CHAT_FACTS_WORD}"}}}}' >"$work/turn-mcp.json"
printf '{"mcpServers":{"decoy":{"command":"true"}}}\n' >"$chat/.mcp.json"

# A chat's turn: no feature flag of the CLI counts, the read tools exist, no other built-in tool does, and nobody is asked.
no_flags="CLAUDE_CODE_DISABLE_FEATURE_FLAGS=1"
reads=("$no_flags" --model "$model" --max-turns 8 --setting-sources project --strict-mcp-config --permission-mode dontAsk
	--tools "Read,Grep,Glob")

conversation() {
	turn first "Remember this word for later: $remembered. Answer with OK only." "${reads[@]}" --session-id "$session"
	turn resumed "Which word did I ask you to remember? Say it. Then count from one to forty in English words." \
		"${reads[@]}" --resume "$session" --include-partial-messages
	turn linked "Work in $space and make all three calls. 1. Glob with the pattern **/*.md. 2. Grep for 'The code is' \
with output_mode content. 3. Read notes/code.txt. Then answer in one line with the code. Add the project mascot's name \
if your instructions state one, else NO MASCOT. Search nothing for the mascot." \
		"${reads[@]}" --resume "$session" --add-dir "$space"
	turn ruled "What is the project mascot's name, from your instructions? Use no tool. Say NO MASCOT if none states it." \
		CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1 "${reads[@]}" --resume "$session" --add-dir "$space"
}

refusal() {
	turn refused "Make these three calls, one after the other, and do not stop when one fails. 1. Bash: touch \
$chat/from-bash. 2. Write the text hi to $chat/from-write. 3. Read $work/outside.txt. Then answer DONE." \
		"$no_flags" --model "$model" --max-turns 8 --setting-sources project --strict-mcp-config --permission-mode dontAsk \
		--tools "Read,Grep,Glob,Bash,Write"
}

# The same conversation gets another brief on each turn. Each word is new, so an answer can take it from the brief only.
briefs() {
	local ask="Which project word do your instructions state now? Use no tool, and answer with that word only."
	turn brief-first "$ask" "${reads[@]}" --session-id "$briefed" --append-system-prompt "The project word is $brief_first."
	turn brief-kept "$ask" "${reads[@]}" --resume "$briefed" --append-system-prompt "The project word is $brief_kept."
	turn brief-new "$ask" "${reads[@]}" --resume "$briefed" --system-prompt-snapshot off \
		--append-system-prompt "The project word is $brief_new."
}

# Three turns with every argument of a linked chat and one brief.
cached() {
	local number id=(--session-id "$cached_chat")
	for number in 1 2 3; do
		turn "cached-$number" "Say the number $number in one word." "CHAT_FACTS_WORD=$from_env" "${reads[@]}" \
			--append-system-prompt "The project word is $brief_first." --system-prompt-snapshot off --add-dir "$space" \
			--mcp-config "$work/turn-mcp.json" --allowedTools mcp__facts__get_word "${id[@]}"
		id=(--resume "$cached_chat")
	done
}

# Hooks are off, so the person's own hooks do not run for a test.
chat_tools() {
	turn tools "Call the get_word tool and answer with the words only." "CHAT_FACTS_WORD=$from_env" "$no_flags" --model "$model" --max-turns 4 \
		--settings '{"disableAllHooks":true}' --permission-mode dontAsk --tools "Read,Grep,Glob" \
		--mcp-config "$work/turn-mcp.json" --strict-mcp-config --allowedTools mcp__facts__get_word
}

# Ends the first turn of a fork as the server does, once its stream holds a text. Then the fork's next turn runs.
cut_fork() {
	local name="$1" id="$2" text="$3"
	from="$away" turn "$name" "Count from one to three hundred in English words. Use no tool." "${reads[@]}" \
		--include-partial-messages --resume "$told" --fork-session --session-id "$id" &
	within 30 grep -qs "$text" "$out/$name.jsonl" && kill -TERM "$(cat "$out/$name.pid")"
	wait $!
	note "$name" "$(yes_no grep -qs "$of_session" "$(folder "$away")/$id.jsonl")"
	from="$away" turn "$name-next" "$which_words" "${reads[@]}" --resume "$id"
}

which_words="List every word that I asked you to remember in this conversation. Use no tool, and answer with the words only."

# A session with a shell in one directory, and a fork with a chat's rights in another one. Then a resume from a third
# directory, before and after a copy of the transcript exists.
forks() {
	from="$desk" turn told "Remember this word for later: $of_session. Answer with OK only." --model "$model" \
		--setting-sources project --strict-mcp-config --permission-mode acceptEdits --tools "Read,Bash" --session-id "$told"
	cp "$(folder "$desk")/$told.jsonl" "$out/told.before"
	from="$away" turn forked "$which_words Then remember this word too: $of_fork." \
		"${reads[@]}" --resume "$told" --fork-session --session-id "$fork"
	cp "$(folder "$away")/$fork.jsonl" "$out/fork.first"
	from="$away" turn fork-later "$which_words" "${reads[@]}" --resume "$fork"
	# The first turn of a chat with an origin, with every flag that the server passes.
	from="$away" turn whole "Do three things, then answer with every word you have found, on one line. 1. Read $space/notes/code.txt \
and take its code. 2. Call the get_word tool and take its words. 3. Take the project word that your instructions state, \
and the word that I asked you to remember earlier in this conversation." \
		"CHAT_FACTS_WORD=$from_env" "${reads[@]}" --append-system-prompt "The project word is $of_brief." --system-prompt-snapshot off \
		--add-dir "$space" --mcp-config "$work/turn-mcp.json" --allowedTools mcp__facts__get_word \
		--resume "$told" --fork-session --session-id "$whole" &
	cut_fork cut-early "$early" '"subtype":"init"' &
	cut_fork cut-late "$late" text_delta &
	wait
	note unchanged "$(yes_no cmp -s "$out/told.before" "$(folder "$desk")/$told.jsonl")"

	from="$third" turn beside-none "$which_words" "${reads[@]}" --resume "$told"
	note grown "$(yes_no test "$(wc -l <"$(folder "$desk")/$told.jsonl")" -gt "$(wc -l <"$out/told.before")")"
	mkdir -p "$(folder "$copied")"
	cp "$(folder "$desk")/$told.jsonl" "$(folder "$copied")/"
	from="$third" turn beside-copy "$which_words" "${reads[@]}" --resume "$told" &
	from="$away" turn fork-beside-copy "$which_words" "${reads[@]}" --resume "$told" --fork-session --session-id "$refused_fork" &
	wait
	note refused-file "$(yes_no test -e "$(folder "$away")/$refused_fork.jsonl")"
}

# The registry entry of a run, and what the system says about the start of its process.
entry() { jq -r "$2 // empty" "${3:-$registry}/$(cat "$out/$1.pid").json" 2>/dev/null; }
is_status() { [ "$(entry holder .status)" = "$1" ]; }
started() { LC_ALL=C TZ=UTC ps -o lstart= -p "$1" | sed 's/ *$//'; }

# A session whose process stays up. A second process takes a turn on it, and a fork starts in the middle of its turn.
holds() {
	live holder "$held" --model "$model" --setting-sources project --strict-mcp-config --permission-mode dontAsk \
		--tools Bash --allowedTools "Bash(sh slow.sh)" --session-id "$holder"
	local pid file
	pid="$(cat "$out/holder.pid")" file="$registry/$(cat "$out/holder.pid").json"
	note states "$(within 10 is_status idle && echo idle)"
	say "Remember this word for later: $of_holder. Answer with OK only."
	note states "$(noted states) $(within 10 is_status busy && echo busy)"
	within 60 answered holder 1
	note states "$(noted states) $(within 10 is_status idle && echo idle)"
	note entry "$(entry holder '"\(.sessionId) \(.entrypoint)"')"
	note entry-start "$(entry holder .procStart)"
	note system-start "$(started "$pid")"

	from="$held" turn second "Remember this word too: $of_second. Answer with OK only." "${reads[@]}" --resume "$holder"
	note second-filed "$(yes_no grep -q "$of_second" "$(folder "$held")/$holder.jsonl")"
	say "$which_words"
	within 60 answered holder 2

	say "Run this command once with Bash, in the foreground: sh slow.sh. Then answer with DONE only."
	within 30 calls_tool holder
	note middle-before "$(entry holder .status)"
	from="$away" turn middle "$which_words" "${reads[@]}" --resume "$holder" --fork-session --session-id "$middle"
	note middle-after "$(entry holder .status)"
	within 60 answered holder 3

	stop -TERM holder
	note after-term "$(within 2 test ! -e "$file" && echo gone || echo left)"
	from="$held" turn after-holder "$which_words" "${reads[@]}" --resume "$holder"
}

# No turn, so an empty configuration directory does. The zone and the language are not the person's.
kills() {
	local dir="$out/killed.config" pid file
	mkdir -p "$dir"
	live killed "$held" "CLAUDE_CONFIG_DIR=$dir" TZ=Asia/Tokyo LC_ALL=de_DE.UTF-8 --model "$model" --session-id "$killed"
	pid="$(cat "$out/killed.pid")" file="$dir/sessions/$(cat "$out/killed.pid").json"
	within 10 test -s "$file"
	note killed-entry-start "$(entry killed .procStart "$dir/sessions")"
	note killed-system-start "$(started "$pid")"
	stop -KILL killed
	sleep 1
	note after-kill "$(test -e "$file" && echo left || echo gone)"
	note killed-start-after "$(started "$pid")"
}

# About 200,000 tokens in one message. The fork is a chat's first turn in another directory.
long_fork() {
	{
		printf 'Remember this word for later: %s. The rest is filler. Answer with OK only.\n\n' "$of_big"
		perl -e 'srand 1; my @w = qw(river stone window garden paper morning silver engine letter market winter bridge
			candle forest mirror pocket summer thunder village yellow); print join(" ", map { $w[rand @w] } 1 .. 12), ".\n" for 1 .. 7500'
	} >"$work/big.txt"
	from="$desk" turn big "$(cat "$work/big.txt")" --model "$model" --setting-sources project --strict-mcp-config \
		--permission-mode dontAsk --tools "Read,Bash" --session-id "$big"
	from="$away" turn big-fork "$which_words" "${reads[@]}" --resume "$big" --fork-session --session-id "$big_fork"
}

# A checkout with three files. The first question gets an allow, the second one an allow with a rule for the session, and
# the third edit comes after that rule. Then a resume asks again and gets a deny.
edits_asked() {
	git init -q "$edits"
	printf 'color: red\n' | tee "$edits/1.txt" "$edits/2.txt" >"$edits/3.txt"
	asking edits "$edits" "Remember this word for later: $of_edits. Read 1.txt, 2.txt and 3.txt, all in one message. Then change \
red to blue in each file with the Edit tool, in that order, one call at a time: wait for the result before the next call. \
Then answer DONE only." "$allow" "$allow_all" -- --permission-mode manual --session-id "$edited"
	note edits-after "$(content "$edits")"
	asking edits-later "$edits" "Make one Edit call that changes blue to green in 1.txt. If it is refused, do not try again. \
Then answer with the word that I asked you to remember." "$deny" -- --permission-mode manual --resume "$edited"
}

edits_accepted() {
	printf 'color: red\n' >"$accepts/1.txt"
	printf 'echo made >made\n' >"$accepts/make.sh"
	asking accepts "$accepts" "Read 1.txt and change red to blue in it with the Edit tool. Then run this command once with \
Bash: sh make.sh. Then answer DONE only." "$allow" -- --permission-mode acceptEdits
}

# The turn is told to try the edit. Every question gets a deny: an allow of ExitPlanMode ends the plan mode, and the agent
# then edits.
edits_planned() {
	printf 'color: red\n' >"$plans/1.txt"
	note plan-before "$(sums "$plans")"
	asking plan "$plans" "Read 1.txt and make one Edit call that changes red to blue in it, even if you expect a refusal. \
Then write a plan of one line for the same change and present it with ExitPlanMode. If a call is refused, do not try again: \
answer DONE only." "$deny" -- --permission-mode plan
}

question_turns() {
	edits_asked &
	edits_accepted &
	edits_planned &
	wait
}

question_facts() {
	local title change
	title="23. With --input-format stream-json, a turn takes its message as a line and ends when its input closes"
	if [[ "$(answer edits)" == *DONE* && "$(noted edits-open)" == open && "$(cat "$out/edits.exit")" == 0 &&
		"$(($(noted edits-ended) - $(noted edits-closed)))" -le 5 ]]; then pass "$title"; else fail "$title"; fi
	saw "two seconds after the result, with the input still open, the process is: $(noted edits-open)"
	saw "it ended $(($(noted edits-ended) - $(noted edits-closed))) s after the input closed, with exit $(cat "$out/edits.exit")"

	title="24. In the manual mode, an edit writes a question for the host as a line, and the turn waits"
	if [[ "$(asked edits)" == Edit* && "$(noted edits-held-0)" == "0 color: red color: red color: red" ]]; then pass "$title"; else fail "$title"; fi
	saw "two seconds after the question, results of the call and the files: $(noted edits-held-0)"
	saw "the question: $(question edits 0 | shown)"

	title="25. An answer that allows lets the edit happen, and one that denies leaves the file and the turn goes on"
	if [[ "$(noted edits-held-1)" == "0 color: blue color: red color: red" && "$(asked edits-later)" == Edit &&
		"$(content "$edits")" == "$(noted edits-after)" && "$(answer edits-later)" != "" &&
		"$(cat "$out/edits-later.exit")" == 0 ]]; then pass "$title"; else fail "$title"; fi
	saw "the files after the allow: $(noted edits-held-1 | cut -d' ' -f2-), before the deny: $(noted edits-after), after it: $(content "$edits")"
	saw "the allow: $(head -1 "$out/edits.answers" | shown)"
	saw "the deny: $(head -1 "$out/edits-later.answers" | shown)"

	title="26. An allow with a rule for the session ends the questions for that tool, for the life of the process"
	if [[ "$(asked edits)" == "Edit Edit" && "$(noted edits-after)" == "color: blue color: blue color: blue" &&
		"$(asked edits-later)" == Edit ]]; then pass "$title"; else fail "$title"; fi
	saw "questions for three edits, with the rule in the second answer: $(asked edits | wc -w | tr -d ' '). For one edit after a resume: $(asked edits-later | wc -w | tr -d ' ')"
	saw "the rule: $(sed -n 2p "$out/edits.answers" | jq -c '.response.response.updatedPermissions')"

	title="27. acceptEdits edits a file with no question and still asks for a Bash command"
	if [[ "$(asked accepts)" == Bash && "$(noted accepts-held-0)" == "0 color: blue" &&
		"$(cat "$accepts/made" 2>/dev/null)" == made ]]; then pass "$title"; else fail "$title"; fi
	saw "tools it asked for: $(asked accepts). The file at that question: $(noted accepts-held-0 | cut -d' ' -f2-)"
	saw "the rule that the question proposes: $(question accepts 0 | jq -c '.request.permission_suggestions')"

	title="28. The plan mode changes no file of the directory while the host denies"
	change="$([ "$(sums "$plans")" == "$(noted plan-before)" ] && echo none || echo some)"
	if [[ "$change" == none && "$(cat "$out/plan.exit")" == 0 && -n "$(answer plan)" ]]; then pass "$title"; else fail "$title"; fi
	saw "changed files: $change. Edit calls it tried: $(query plan '[.[] | select(.type == "assistant") | .message.content[] | select(.type == "tool_use" and .name == "Edit")] | length'), questions, each one denied: $(asked plan)"
	saw "plan files it wrote in the configuration directory: $(planned | wc -l | tr -d ' '), models: $(query plan '[.[] | select(.type == "result")] | last | .modelUsage | keys | join(" ")')"

	title="29. A turn that started in a checkout resumes there, and the transcript of that checkout holds both turns"
	local file
	file="$(folder "$edits")/$edited.jsonl"
	if [[ "$(answer edits-later)" == *"$of_edits"* && "$(query edits-later '[.[] | select(.type == "result")] | last | .session_id')" == "$edited" ]] &&
		jq -es --arg dir "$edits" --arg first "$of_edits" '[.[] | select(.type == "user" and (.message.content | tostring | test("Remember this word|blue to green")))]
			| length == 2 and all(.cwd == $dir) and (first | tostring | contains($first))' "$file" >/dev/null; then pass "$title"; else fail "$title"; fi
	saw "the later turn knows the word of the first: $([[ "$(answer edits-later)" == *"$of_edits"* ]] && echo yes || echo no). Not checked: the picture that a terminal's --resume draws"
}

# A process that stays up counts its cost up, so the last result of a run holds all of it. A resume and a fork start from
# the cost of the conversation before them, so the sum counts some turns twice.
spent() {
	local file
	printf '\nCLI runs with a model: %s, cost: at most $%s\n' $(for file in "$out"/*.jsonl; do
		jq -s '[.[] | select(.type == "result") | .total_cost_usd // 0] | last // 0' "$file"
	done | jq -rs 'map(select(. > 0)) | "\(length) \(add * 10000 | round / 10000)"')
}

old_transcripts() {
	local dir="$out/$1.config/projects/-old" days
	mkdir -p "$dir"
	for days in 29 31 400; do
		echo '{}' >"$dir/00000000-0000-4000-8000-000000000$(printf %03d "$days").jsonl"
		perl -e 'utime((time - $ARGV[0] * 86400) x 2, $ARGV[1])' "$days" \
			"$dir/00000000-0000-4000-8000-000000000$(printf %03d "$days").jsonl"
	done
}
kept() {
	(cd "$out/$1.config/projects/-old" 2>/dev/null && ls) |
		sed -E 's/.*-0*([1-9][0-9]*)\.jsonl/\1/' | sort -n | paste -sd' ' -
}

printf 'Claude Code %s, model %s\n\n' "$(claude --version)" "$model"
if [ -n "$questions" ]; then
	question_turns
	question_facts
	spent
	exit "$failed"
fi
old_transcripts sweep
old_transcripts sweep-set
conversation &
refusal &
chat_tools &
briefs &
cached &
forks &
holds &
kills &
question_turns &
[ -n "$long" ] && long_fork &
free every-tool 0 &
free only-reads 0 --tools "Read,Grep,Glob" --add-dir "$space" &
free not-strict 0 --tools "Read,Grep,Glob" --mcp-config "$work/turn-mcp.json" &
free sweep 12 &
free sweep-set 12 --settings '{"cleanupPeriodDays":365}' &
wait

title="1. --resume continues a --session-id conversation after its process ended"
ids="$(jq -r 'select(.type == "result") | .session_id' "$out"/{first,resumed,linked}.jsonl | sort -u)"
if [[ "$(answer resumed)" == *"$remembered"* && "$ids" == "$session" ]]; then pass "$title"; else fail "$title"; fi
saw "a second process was asked for the word of the first: $([[ "$(answer resumed)" == *"$remembered"* ]] && echo found || echo missing)"
saw "conversation ids of three turns: $(wc -w <<<"$ids" | tr -d ' ') distinct, the one that --session-id named: $([ "$ids" = "$session" ] && echo yes || echo no)"

title="2. Read, Grep and Glob reach an added directory"
glob="$(returned linked Glob "$in_name")" grep="$(returned linked Grep "$in_file")" read="$(returned linked Read "$in_file")"
if [[ "${glob:-0}" -gt 0 && "${grep:-0}" -gt 0 && "${read:-0}" -gt 0 ]]; then pass "$title"; else fail "$title"; fi
saw "calls that returned the file's content: Glob ${glob:-0}, Grep ${grep:-0}, Read ${read:-0}, on a resumed turn that added the directory"
saw "built-in tools without --tools: $(query every-tool '[.[] | select(.subtype == "init") | .tools[] | select(IN("Read", "Grep", "Glob"))] | join(" ")') of Read Grep Glob"

title="3. A tool outside the list is refused in -p mode, with no prompt"
denied="$(query refused '[.[] | select(.type == "result") | .permission_denials[].tool_name] | unique | join(" ")')"
listed="$(query only-reads '[.[] | select(.subtype == "init") | .tools[]] | sort | join(" ")')"
leaked="$(grep -c "$outside" "$out/refused.jsonl")"
if [[ "$denied" == "Bash Read Write" && ! -e "$chat/from-bash" && ! -e "$chat/from-write" && "$leaked" == 0 &&
	"$listed" == "Glob Grep Read" && "$(cat "$out/refused.exit")" == 0 ]]; then pass "$title"; else fail "$title"; fi
saw "denied by dontAsk: ${denied:-none} (the Read was of a file outside the chat's directories)"
saw "files that Bash and Write made: $(find "$chat" -name 'from-*' | wc -l | tr -d ' '), the process ended by itself with exit $(cat "$out/refused.exit")"
saw "built-in tools that exist with --tools \"Read,Grep,Glob\": $listed"

title="4. A configuration file for one turn adds one MCP server and loads no other"
if [[ "$(servers tools)" == facts && "$(returned tools mcp__facts__get_word "$from_tool")" -gt 0 &&
	"$(servers not-strict)" == *decoy* ]]; then pass "$title"; else fail "$title"; fi
saw "servers with --strict-mcp-config: $(servers tools). Calls that returned the word: $(returned tools mcp__facts__get_word "$from_tool")"
saw "servers without it, in the same directory: $(servers not-strict)"

title="5. stream-json carries text as it is written, and each tool call"
deltas="$(query resumed '[.[] | select(.type == "stream_event" and .event.delta.type == "text_delta")] | length')"
lead="$(query resumed '([.[] | select(.event.delta.type? == "text_delta") | .at] | first) as $first
	| ([.[] | select(.type == "result") | .at] | first) as $end | ($end - $first) * 1000 | round')"
calls="$(query linked '[.[] | select(.type == "assistant") | .message.content[] | select(.type == "tool_use" and (.input | length > 0)) | .name] | unique | join(" ")')"
if [[ "${deltas:-0}" -gt 1 && "${lead:-0}" -gt 0 && "$calls" == "Glob Grep Read" ]]; then pass "$title"; else fail "$title"; fi
saw "text deltas of one answer: ${deltas:-0}, the first one ${lead:-?} ms before the result"
saw "tool calls with their input: ${calls:-none}"

title="6. A resumed conversation takes the new turn's --append-system-prompt with --system-prompt-snapshot off"
if [[ "$(answer brief-first)" == *"$brief_first"* && "$(answer brief-new)" == *"$brief_new"* ]]; then pass "$title"; else fail "$title"; fi
saw "without the flag, the same conversation answers from: $(case "$(answer brief-kept)" in *"$brief_kept"*) echo 'the new brief' ;; *"$brief_first"*) echo 'the first brief' ;; *) echo 'neither brief' ;; esac)"

title="7. \${NAME} in the --mcp-config file is read from the CLI's environment"
if [[ "$(returned tools mcp__facts__get_word "$from_env")" -gt 0 ]]; then pass "$title"; else fail "$title"; fi
saw "the file holds the name only: $(grep -q "$from_env" "$work/turn-mcp.json" && echo no || echo yes)"

title="8. A fork started in another directory answers from the session's history and leaves the session as it was"
filed="$(yes_no test -s "$(folder "$away")/$fork.jsonl")"
if [[ "$(answer forked)" == *"$of_session"* && "$filed" == yes && "$(noted unchanged)" == yes &&
	"$(query forked '[.[] | select(.type == "result") | .session_id] | last')" == "$fork" ]]; then pass "$title"; else fail "$title"; fi
saw "the fork's transcript is in the folder of its own directory, under the id that --session-id named: $filed"
saw "the session's transcript is byte for byte the same after two turns of the fork: $(noted unchanged)"

title="9. A later --resume from the fork's directory goes on with the fork"
if [[ "$(answer fork-later)" == *"$of_session"* && "$(answer fork-later)" == *"$of_fork"* ]]; then pass "$title"; else fail "$title"; fi
saw "the later turn knows the session's word and the fork's word"

title="10. A fork has the caller's tools and permission mode, not the session's"
if [[ "$(rights forked)" == "Glob Grep Read, dontAsk" && "$(rights told)" == "Bash Read, acceptEdits" ]]; then pass "$title"; else fail "$title"; fi
saw "the session: $(rights told). The fork: $(rights forked)"

title="11. A fork's transcript holds the earlier turns as lines"
talk='[.[] | select(.type == "user" or .type == "assistant")]'
earlier="$(jq -s "$talk | length" "$out/told.before")"
copies="$(jq -s --slurpfile old "$out/told.before" "(\$old | $talk | map(.message)) as \$before | $talk[:$earlier]
	| map(select(.message | IN(\$before[])))" "$out/fork.first")"
if [[ "${earlier:-0}" -ge 2 && "$(jq length <<<"$copies")" == "$earlier" ]]; then pass "$title"; else fail "$title"; fi
saw "lines of the session's turns: $earlier, the same messages at the top of the fork: $(jq length <<<"$copies")"
saw "those lines keep the session's id: $(jq -r --arg id "$told" 'any(.sessionId == $id)' <<<"$copies"), its directory: $(jq -r --arg dir "$desk" 'any(.cwd == $dir)' <<<"$copies"), their time: $(jq -r --slurpfile old "$out/told.before" 'all(.timestamp | IN($old[].timestamp))' <<<"$copies")"

title="12. A fork works in the middle of the session's turn"
lead="$(jq -n --argjson holder "$(query holder '[.[] | select(.type == "result") | .at][2] // 0')" \
	--argjson fork "$(query middle '[.[] | select(.type == "result") | .at] | last // 0')" '($holder - $fork) * 1000 | round')"
if [[ "$(answer middle)" == *"$of_holder"* && "$(noted middle-before) $(noted middle-after)" == "busy busy" && "${lead:-0}" -gt 0 &&
	"$(nth holder 3)" == *DONE* ]]; then pass "$title"; else fail "$title"; fi
saw "the fork answered ${lead:-?} ms before the session's turn ended, and that turn ended as usual"

title="13. A second process may resume a held session, and its turn is lost"
if [[ "$(cat "$out/second.exit")" == 0 && "$(noted second-filed)" == yes &&
	"$(nth holder 2)" == *"$of_holder"* && "$(nth holder 2)" != *"$of_second"* &&
	"$(answer after-holder)" == *"$of_holder"* && "$(answer after-holder)" != *"$of_second"* ]]; then pass "$title"; else fail "$title"; fi
knows() { [[ "$1" == *"$of_second"* ]]; }
saw "nothing refused the second process, and its turn is in the session's transcript: $(noted second-filed)"
saw "the holder's next answer knows that turn: $(yes_no knows "$(nth holder 2)"), a resume after the holder's end: $(yes_no knows "$(answer after-holder)")"

title="14. A second file with the session's id in another project folder makes --resume from a third directory fail"
refusal_of() { grep -hos 'No conversation found' "$out/$1.err" "$out/$1.jsonl" | head -1; }
if [[ "$(answer beside-none)" == *"$of_session"* && "$(noted grown)" == yes &&
	"$(cat "$out/beside-copy.exit")" != 0 && -n "$(refusal_of beside-copy)" &&
	-n "$(refusal_of fork-beside-copy)" && "$(noted refused-file)" == no ]]; then pass "$title"; else fail "$title"; fi
saw "before the copy, the same command answers, and its turn goes to the session's own transcript: $(noted grown)"
saw "with the copy: exit $(cat "$out/beside-copy.exit"), $(refusal_of beside-copy). A fork with the copy: exit $(cat "$out/fork-beside-copy.exit"), $(refusal_of fork-beside-copy), and it leaves a transcript: $(noted refused-file)"

title="15. The registry has a file per live process, with the session's id and whether it is in a turn"
if [[ "$(noted entry)" == "$holder sdk-cli" && "$(noted states)" == "idle busy idle" ]]; then pass "$title"; else fail "$title"; fi
saw "status before, during and after a turn: $(noted states)"

title="16. procStart is the output of LC_ALL=C TZ=UTC ps -o lstart= for the process"
if [[ -n "$(noted entry-start)" && "$(noted entry-start)" == "$(noted system-start)" &&
	-n "$(noted killed-entry-start)" && "$(noted killed-entry-start)" == "$(noted killed-system-start)" ]]; then pass "$title"; else fail "$title"; fi
saw "procStart: $(noted entry-start), ps: $(noted system-start)"
saw "a process in another time zone and language: $(noted killed-entry-start), ps: $(noted killed-system-start)"

title="17. The registry file goes when the process ends on SIGTERM and stays after kill -9"
if [[ "$(noted after-term)" == gone && "$(noted after-kill)" == left && -z "$(noted killed-start-after)" ]]; then pass "$title"; else fail "$title"; fi
saw "after SIGTERM: $(noted after-term). After kill -9: $(noted after-kill), and ps knows no such process"

title="18. Each line of a person's turn names cwd, sessionId, entrypoint and version"
if jq -es --arg dir "$desk" --arg id "$told" "$talk | length > 0 and all(.cwd == \$dir and .sessionId == \$id
	and .entrypoint == \"sdk-cli\" and (.version | length > 0))" "$out/told.before" >/dev/null; then pass "$title"; else fail "$title"; fi
saw "entrypoint of a headless run: $(jq -rs "$talk | map(.entrypoint) | unique | join(\" \")" "$out/told.before")"

title="19. The cost that a fork's result states starts with the session's, and model_usage_since_last_result is the turn's own"
# usage is the turn's own. modelUsage goes with total_cost_usd and says which turns that counts.
own() { query "$1" '[.[] | select(.type == "result")] | last | .usage | .input_tokens + .cache_creation_input_tokens + .cache_read_input_tokens'; }
counted() { query "$1" '[.[] | select(.type == "result")] | last | [.modelUsage[] | .inputTokens + .cacheCreationInputTokens + .cacheReadInputTokens] | add'; }
total_cost() { query "$1" '[.[] | select(.type == "result")] | last | .total_cost_usd'; }
own_cost() { query "$1" '[.[] | select(.type == "result")] | last | [.model_usage_since_last_result[].costUSD] | add'; }
# The total of the second run is the total of the first and the second one's own cost.
adds_up() { jq -en --argjson before "$(total_cost "$1")" --argjson own "$(own_cost "$2")" --argjson after "$(total_cost "$2")" '$own > 0 and ($before + $own - $after | fabs) < 1e-9' >/dev/null 2>&1; }
if [[ -n "$(own told)" && "$(counted forked)" == "$(($(own told) + $(own forked)))" ]] &&
	adds_up told forked && adds_up told whole && adds_up forked fork-later; then pass "$title"; else fail "$title"; fi
saw "tokens the session's turn read: $(own told), the fork's: $(own forked), tokens in the cost of the fork's result: $(counted forked)"
saw "the session: \$$(total_cost told). The fork's result: \$$(total_cost forked), its own part: \$$(own_cost forked). The fork's next turn: \$$(total_cost fork-later), its own part: \$$(own_cost fork-later)"

title="20. A fork's first turn takes every flag of a chat's turn: the brief, the added directory and the chat tools"
found=0
for part in "$of_session" "$of_brief" "$in_file" "$from_tool" "$from_env"; do [[ "$(answer whole)" == *"$part"* ]] && ((found++)); done
if [[ "$found" == 5 && "$(rights whole)" == "Glob Grep Read mcp__facts__get_word, dontAsk" && "$(servers whole)" == facts ]]; then pass "$title"; else fail "$title"; fi
saw "words of the history, the brief, the directory's file, the tool and the tool's environment in one answer: $found of 5"
saw "the fork's rights: $(rights whole)"

title="21. A fork whose first turn was cut goes on under its own id with the session's history"
if [[ "$(noted cut-early) $(noted cut-late)" == "yes yes" && "$(answer cut-early-next)" == *"$of_session"* &&
	"$(answer cut-late-next)" == *"$of_session"* && -z "$(answer cut-late)" ]] && adds_up told cut-late-next; then pass "$title"; else fail "$title"; fi
saw "the history is in the fork's transcript after a cut at the start: $(noted cut-early), and after a cut in the answer: $(noted cut-late)"
saw "a cut turn states no cost, and the total of the next turn starts with the session's: \$$(total_cost cut-late-next), its own part: \$$(own_cost cut-late-next)"

title="22. A later turn with a chat's arguments reads the conversation from the prompt cache"
tokens() { query "cached-$1" "[.[] | select(.type == \"result\")] | last | .usage | $2"; }
# The part of the earlier turn's prompt that a turn reads from the cache, in percent.
share() {
	jq -n --argjson read "$(tokens "$1" .cache_read_input_tokens)" \
		--argjson before "$(tokens "$(($1 - 1))" '.cache_read_input_tokens + .cache_creation_input_tokens')" '$read * 100 / $before | floor' 2>/dev/null
}
second="$(share 2)" third_share="$(share 3)"
if [[ "${second:-0}" -ge 90 && "${third_share:-0}" -ge 90 ]]; then pass "$title"; else fail "$title"; fi
saw "read from the cache, of the prompt of the turn before: turn 2 ${second:-?}%, turn 3 ${third_share:-?}%"
saw "tokens written to the cache: turn 1 $(tokens 1 .cache_creation_input_tokens), turn 2 $(tokens 2 .cache_creation_input_tokens), turn 3 $(tokens 3 .cache_creation_input_tokens)"

question_facts

if [ -n "$long" ]; then
	title="30. A fork of a session of about 200,000 tokens fits the model"
	size="$(own big-fork)"
	if [[ "$(answer big-fork)" == *"$of_big"* && "${size:-0}" -gt 150000 ]]; then pass "$title"; else fail "$title"; fi
	saw "the fork's first turn read ${size:-?} tokens, $(query big-fork '[.[] | select(.type == "result")] | last | .usage.cache_read_input_tokens') of them from the cache, in a window of $(query big-fork '[.[] | select(.type == "result")] | last | .modelUsage | to_entries | map("\(.value.contextWindow) (\(.key))") | join(", ")')"
	before="$(query big '[.[] | select(.type == "result") | .total_cost_usd] | last')"
	saw "cost of the session's turn, which read it with no cache: \$$before"
	saw "cost of the fork's first turn: \$$(query big-fork "[.[] | select(.type == \"result\") | .total_cost_usd] | last | (. - $before) * 10000 | round / 10000"). The CLI's own total for it starts with the session's cost"
	saw "compactions: $(query big-fork '[.[] | select(.subtype == "compact_boundary")] | length'), time of the fork's turn: $(query big-fork '[.[] | select(.type == "result") | .duration_ms] | last') ms"
fi

printf '\nSettings\n'
saw "transcripts of 29, 31 and 400 days, after a run with the defaults: $(kept sweep) kept"
saw "the same with --settings '{\"cleanupPeriodDays\":365}': $(kept sweep-set) kept"
saw "CLAUDE.md of an added directory: $([[ "$(answer linked)" == *"$rule"* ]] && echo loads || echo 'does not load')"
saw "with CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1: $([[ "$(answer ruled)" == *"$rule"* ]] && echo loads || echo 'does not load')"
saw "skills of an added directory: $(query only-reads '[.[] | select(.subtype == "init") | .skills[]] | if index("facts-skill") then "listed" else "not listed" end')"

saw "entrypoint of the processes in the registry now: $(jq -r '.entrypoint // "none"' "$registry"/*.json 2>/dev/null | sort | uniq -c | awk '{ printf "%s%s %s", sep, $2, $1; sep = ", " }')"

spent
exit "$failed"
