from __future__ import annotations

import numpy as np


def clean_rgba(array: np.ndarray) -> np.ndarray:
    out = np.asarray(array, dtype=np.uint8).copy()
    out[..., :3][out[..., 3] == 0] = 0
    return out
