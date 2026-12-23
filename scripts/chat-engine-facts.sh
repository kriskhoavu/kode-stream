#!/usr/bin/env bash
# Runs the real Claude Code CLI and checks the facts that a chat rests on. See usage below.
set -uo pipefail

usage() {
	cat <<'USAGE'
Checks the facts about Claude Code that a chat rests on, with the real CLI, and prints pass or fail per fact.

Usage:
  scripts/chat-engine-facts.sh

It costs a few cents and uses the sign-in of the person who runs it, so it is not part of make verify. The turns run
on $CHAT_FACTS_MODEL, by default haiku. The checks that need no model run on an empty configuration directory.
Everything is made under a temporary directory. At exit the script removes that directory and, with claude purge, the
transcripts of its own turns.
USAGE
	exit "${1:-0}"
}

case "${1:-}" in
"") ;;
-h | --help) usage ;;
*) usage 2 ;;
esac
for tool in claude jq perl uuidgen; do
	command -v "$tool" >/dev/null || { echo "$tool is not installed" >&2; exit 2; }
done

model="${CHAT_FACTS_MODEL:-haiku}"
work="$(cd "$(mktemp -d)" && pwd -P)"
chat="$work/chat"
space="$work/workspace"
out="$work/out"
mkdir -p "$chat" "$space/notes" "$space/.claude/skills/facts-skill" "$out"
failed=0

cleanup() {
	(cd "$work" && claude purge --yes "$chat" >/dev/null 2>&1)
	rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

word() { uuidgen | tr -d '-' | tr '[:upper:]' '[:lower:]' | cut -c1-10; }

pass() { printf 'PASS  %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1"; failed=1; }
saw() { printf '      %s\n' "$1"; }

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
	(cd "$dir" && exec env -i "${vars[@]}" perl -e 'alarm 120; exec @ARGV or exit 127' claude -p \
		--output-format stream-json --verbose "$@")
}

# One turn on the person's sign-in. Each line of the stream gains the time it arrived.
turn() {
	local name="$1" message="$2"
	shift 2
	printf '%s' "$message" | cli "$chat" "$@" 2>"$out/$name.err" |
		perl -MTime::HiRes=time -pe 'BEGIN { $| = 1 } s/^\{/sprintf "{\"at\":%.3f,", time/e' >"$out/$name.jsonl"
	echo "${PIPESTATUS[1]}" >"$out/$name.exit"
}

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
servers() { query "$1" '[.[] | select(.subtype == "init") | .mcp_servers[].name] | join(" ")'; }
# How often a tool ran without an error and returned the text.
returned() {
	jq -rs --arg tool "$2" --arg text "$3" '
		([.[] | select(.type == "assistant") | .message.content[] | select(.type == "tool_use" and .name == $tool) | .id]) as $ids
		| [.[] | select(.type == "user") | .message.content | arrays | .[]
			| select(.type == "tool_result" and .is_error != true and (.tool_use_id | IN($ids[])))
			| select(.content | tostring | contains($text))] | length' "$out/$1.jsonl" 2>/dev/null
}

session="$(uuidgen | tr '[:upper:]' '[:lower:]')"
remembered="$(word)" in_file="$(word)" in_name="$(word)" rule="$(word)" outside="$(word)" from_tool="$(word)" from_env="$(word)"
briefed="$(uuidgen | tr '[:upper:]' '[:lower:]')" brief_first="$(word)" brief_kept="$(word)" brief_new="$(word)"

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

# A chat's turn: the read tools exist, no other built-in tool does, and nobody is asked.
reads=(--model "$model" --max-turns 8 --setting-sources project --strict-mcp-config --permission-mode dontAsk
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
		--model "$model" --max-turns 8 --setting-sources project --strict-mcp-config --permission-mode dontAsk \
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

# Hooks are off, so the person's own hooks do not run for a test.
chat_tools() {
	turn tools "Call the get_word tool and answer with the words only." "CHAT_FACTS_WORD=$from_env" --model "$model" --max-turns 4 \
		--settings '{"disableAllHooks":true}' --permission-mode dontAsk --tools "Read,Grep,Glob" \
		--mcp-config "$work/turn-mcp.json" --strict-mcp-config --allowedTools mcp__facts__get_word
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
old_transcripts sweep
old_transcripts sweep-set
conversation &
refusal &
chat_tools &
briefs &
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

printf '\nSettings\n'
saw "transcripts of 29, 31 and 400 days, after a run with the defaults: $(kept sweep) kept"
saw "the same with --settings '{\"cleanupPeriodDays\":365}': $(kept sweep-set) kept"
saw "CLAUDE.md of an added directory: $([[ "$(answer linked)" == *"$rule"* ]] && echo loads || echo 'does not load')"
saw "with CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1: $([[ "$(answer ruled)" == *"$rule"* ]] && echo loads || echo 'does not load')"
saw "skills of an added directory: $(query only-reads '[.[] | select(.subtype == "init") | .skills[]] | if index("facts-skill") then "listed" else "not listed" end')"

printf '\nCLI runs with a model: %s, cost: $%s\n' "$(ls "$out"/*.exit | wc -l | tr -d ' ')" \
	"$(jq -s '[.[] | select(.type == "result") | .total_cost_usd // 0] | add * 10000 | round / 10000' "$out"/{first,resumed,linked,ruled,refused,tools,brief-first,brief-kept,brief-new}.jsonl)"
exit "$failed"
