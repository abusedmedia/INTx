---
name: commit
description: >-
  Stage all changes and create a git commit with a message that matches the
  current diff. Use when the user runs the commit skill, asks to commit, or
  wants a quick git add and commit for the latest changes.
disable-model-invocation: true
---

# Commit

Stage the working tree and commit with a message drawn from the current changes.

## When to run

Only when the user invoked this skill or explicitly asked to commit. Do not
commit on your own after unrelated work.

## Steps

Run these in parallel first:

1. `git status`
2. `git diff` and `git diff --staged`
3. `git log -8 --oneline`

Then:

1. If there is nothing to commit (no untracked files and no modifications), stop
   and say so. Do not create an empty commit.
2. Draft a short commit message from the diff:
   - Prefer this repo's style: lowercase, concise, one line (about 3–8 words).
   - Focus on the why or the main outcome, not a file list.
   - Examples from this repo: `ui and channel improvements`, `app builder in mcp`,
     `mcp oauth and long text handling`.
   - If the user gave an explicit message, use that verbatim.
3. Do not stage secrets (`.env`, `.dev.vars`, credentials, private keys). If those
   are the only changes, warn and stop. If they appear mixed in, leave them out
   and warn.
4. Stage relevant files: `git add` for the intended paths (prefer `git add -A`
   only when the whole tree should go in and no secrets are present).
5. Commit with a HEREDOC:

```bash
git commit -m "$(cat <<'EOF'
message here

EOF
)"
```

6. Run `git status` after the commit and report success (hash + message) or the
   hook failure.

## Safety

- Never update git config.
- Never amend unless the user explicitly asks and the usual amend conditions hold.
- Never push unless the user explicitly asks.
- Never use `--no-verify` or other hook-skipping flags unless the user asks.
- Never use interactive git flags (`-i`).
- If a pre-commit hook fails, fix the issue and create a **new** commit; do not
  amend a failed commit.
