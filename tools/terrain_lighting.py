FIXED_LIGHT_AZIMUTH = 315.0
FIXED_LIGHT_ALTITUDE = 45.0


def lighting_metadata() -> dict[str, float | str]:
    return {
        "type": "fixed",
        "azimuth": FIXED_LIGHT_AZIMUTH,
        "altitude": FIXED_LIGHT_ALTITUDE,
    }
