package api

import (
	"net/http"
	"strconv"
	"strings"
	"unicode"
)

// logLine names a request in one line. Whoever sent the request chose its path, and a decoded path may hold a line
// break, so a path with a character that does not print is written quoted, with that character as its escape.
func logLine(r *http.Request) string {
	path := r.URL.Path
	if strings.ContainsFunc(path, func(char rune) bool { return !unicode.IsPrint(char) }) {
		path = strconv.Quote(path)
	}
	return r.Method + " " + path
}
