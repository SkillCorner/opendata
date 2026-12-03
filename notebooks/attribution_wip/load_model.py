"""Load the integrity notebook's model code into a namespace `g`: Sections 1–6 in full, and the definitions
(functions, constants) of Sections 8b–8f, without running their analyses. Run from the notebooks/ folder."""
import ast
from pathlib import Path
import nbformat

_nb = nbformat.read(Path("defensive_shape_integrity.ipynb"), 4)
g = {}
_code = []
for _c in _nb.cells:
    if _c.cell_type == "markdown" and _c.source.startswith("## 7."):
        break
    if _c.cell_type == "code":
        _code.append("\n".join(l for l in _c.source.splitlines() if not l.lstrip().startswith(("%", "!"))))
exec(compile("\n\n".join(_code), "defensive_shape_integrity", "exec"), g)
_start = next(i for i, c in enumerate(_nb.cells) if c.cell_type == "markdown" and c.source.startswith("## 8b."))
_stop = next(i for i, c in enumerate(_nb.cells) if c.cell_type == "markdown" and c.source.startswith("## 9."))
_SKIP_CALLS = ("cached", "attach_outcomes", "attach_short", "score_table", "attach_8ef")
for _c in _nb.cells[_start:_stop]:
    if _c.cell_type != "code":
        continue
    for _n in ast.parse(_c.source).body:
        keep = isinstance(_n, (ast.FunctionDef, ast.Import, ast.ImportFrom)) or (
            isinstance(_n, ast.Assign) and isinstance(_n.value, (ast.Constant, ast.Set, ast.Dict, ast.List, ast.Tuple))
            and not any(isinstance(x, ast.Call) and getattr(x.func, "id", "") in _SKIP_CALLS for x in ast.walk(_n)))
        if keep:
            try:
                exec(compile(ast.Module([_n], []), "8b-8f", "exec"), g)
            except Exception:
                pass
