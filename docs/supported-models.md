# Control Panel: supported models

These are the model versions with registered automatic presets in `control_panel.py`. Values below are steps / CFG. Model links open their specific Civitai versions.

| Model | Original filename | Recommend | Maximum |
| --- | --- | --- | --- |
| [Anima Aesthetic v1.1](https://civitai.com/models/2458426/anima?modelVersionId=3126581) | `anima-aesthetic-v1.1.safetensors` | 30 / 4 | 50 / 5 |
| [Anima Base v1.0](https://civitai.com/models/2458426/anima?modelVersionId=2945208) | `anima-base-v1.0.safetensors` | 30 / 4 | 50 / 5 |
| [Anima Turbo v1.1](https://civitai.com/models/2458426/anima?modelVersionId=3263843) | `anima-turbo-v1.1.safetensors` | 8 / 1 | 12 / 1 |
| [Anima Turbo v1.2b](https://civitai.com/models/2458426/anima?modelVersionId=3499121) | `anima-turbo-v1.2b.safetensors` | 8 / 1 | 12 / 1 |

Other models can still use manually entered steps, CFG and denoise. Recognizing a model through Civitai does not automatically give it presets: the file must match a registered model and version.

## Identification and cache

Recognition checks the filename first. For an unrecognized filename, a background task calculates SHA256 and checks the local catalog of official model-file hashes, which also works offline. Unknown hashes are looked up through Civitai's public by-hash endpoint. Only the hash is sent, never the model file or its local path. Civitai supplies the version name and original filename; presets are assigned only when the matching diffusion model file belongs to a registered model and version ID. An unknown version never inherits settings from a similar name. The first hash scan reads the model file and can take a moment; wait for identification before choosing an automatic preset. Small identity records are cached in ComfyUI's user directory under `cardbooru/control-panel/model-identities.json`, with up to 512 file and hash entries. Existing caches from `cardbooru/model-identities.json` are migrated when first needed. Unchanged files reuse the hash across restarts, and renamed copies reuse cached Civitai information after hashing. No model copies or preview images are created. Unidentified models retain manual settings.

The Control Panel's **?** opens the searchable list inside ComfyUI. The connected model is highlighted. A green check indicates available presets; a yellow warning indicates no presets. Hover or click the status icon to inspect settings. The information icon opens that model version on Civitai.

Only **Recommend** and **Maximum** are offered. Older workflows using **Personal** fall back to **Recommend**; the personal preset is no longer available. Anima Aesthetic currently shares the Base settings.

[Back to Control Panel](../README.md#tools)
