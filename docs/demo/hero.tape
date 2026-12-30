# Hero GIF for README + landing: `rulereceipt check` on a demo session with one
# broken rule and its proof line. Reproducible: run `vhs docs/demo/hero.tape`
# from the repo root (needs a build in dist/).
#
# No personal data renders: an isolated $HOME (temp dir) + PS1='\w $' means the
# prompt and the quoted rules-file path show as ~/acme, never a real path, name,
# or any office/Nuel path. The demo session lives in docs/demo/ (committed).

Output docs/rulereceipt-hero.gif

Set Shell "bash"
Set FontSize 15
Set Width 1180
Set Height 860
Set Padding 26
Set TypingSpeed 55ms

# ---- hidden setup: isolate HOME, define a local `rulereceipt`, clean prompt ----
Hide
Type `R="$PWD"; rulereceipt(){ node "$R/dist/cli.js" "$@"; }; H="$(cd "$(mktemp -d)" && pwd -P)"; mkdir -p "$H/acme"; cp "$R/docs/demo/project-rules.md" "$H/acme/CLAUDE.md"; cp "$R/docs/demo/session.jsonl" "$H/acme/"; export HOME="$H"; export PS1='\w $ '; cd "$H/acme"; clear`
Enter
Sleep 1200ms
Show

# ---- what viewers see ----
Sleep 900ms
Type "rulereceipt check --transcript session.jsonl"
Sleep 700ms
Enter
Sleep 8s
