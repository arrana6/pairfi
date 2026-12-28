# Offline capacity model

Run from the repository root:

```bash
python3 analysis/infra-capacity/model.py
python3 analysis/infra-capacity/validate_model.py
```

The model uses the 2026-12-23 inventory heads `144795056` / `144795048`. It does not open a socket.

Supplementary hybrid model, preserving accepted RPC figures from `e3a3349`:

```bash
python3 analysis/infra-capacity/hybrid_model.py
python3 analysis/infra-capacity/validate_hybrid.py
```

Fill Agent 4 / Agent 5 measurements in `sensitivity-inputs.json`. Null fields keep labeled defaults.
