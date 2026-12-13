---
name: Python
slug: python
description: Formatting, imports, environments, and typing conventions for Python projects — written as checkable actions.
---

# Python rules

- Always run `ruff check .` and fix what it reports before committing.
- Always format code with `ruff format` (or `black`) before committing.
- Never install packages into the system Python; use a virtual environment or `uv`.
- Never commit a `__pycache__/` directory or a `.pyc` file.
- Always add type hints to the signature of every new public function.
- Never use a bare `except:`; catch a specific exception type.
- Never use a mutable default argument (no `def f(x=[])`); default to `None` and build inside.
- Always pin dependencies in `pyproject.toml` or `requirements.txt`; never leave a new dependency unpinned.
- Never leave a `print()` debug statement in committed code; use `logging` instead.
- Always run `pytest` after editing any file under the package before claiming it works.
