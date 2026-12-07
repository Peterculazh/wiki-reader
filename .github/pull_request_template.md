## What and why
Task: link-here. Written by: human or agent (which model). Reviewed by: name.

## Review checklist
- [ ] Scope matches the task; no unrequested refactors or config changes
- [ ] Edge cases, error paths and async behavior checked
- [ ] Transactions, constraints and races checked; new queries EXPLAINed
- [ ] Migrations safe on large tables and backward compatible
- [ ] Consumers idempotent; offsets committed after side effects
- [ ] Inputs validated, actions authorized, no secrets in code or logs
- [ ] New packages verified: name, maintainer, license
- [ ] Tests fail without the change; none weakened or skipped
- [ ] Timeouts, memory and logs covered; LLM output schema-validated, evals run
