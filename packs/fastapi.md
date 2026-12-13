---
name: FastAPI
slug: fastapi
description: Routing, validation, async, and config conventions for FastAPI services — concrete rules a session can be checked against.
---

# FastAPI rules

- Always define request and response bodies as Pydantic models, never raw `dict`.
- Never read configuration with `os.getenv` scattered through handlers; load it once in a settings module.
- Never hardcode a database URL or secret in source; read it from the environment.
- Always use `async def` for path operations that call `await`; never block the event loop with sync I/O.
- Never call a synchronous blocking library directly in an async handler; run it in a threadpool.
- Always group endpoints with `APIRouter` and include them on the app, not one giant file.
- Never return a SQLAlchemy model directly; return a Pydantic response model.
- Always set an explicit `status_code` on endpoints that create or delete a resource.
- Never disable CORS with a wildcard `allow_origins=["*"]` together with credentials.
- Always run the test client suite (`pytest`) after changing a route before claiming it works.
