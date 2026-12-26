# ComfyUI-Cardbooru

Browse PNG character cards, reuse their prompts, configure generation settings, select image stages for saving, and monitor workflow changes in ComfyUI.

Download cards from the [Cardbooru library](https://cardbooru.com/) or follow the [how-to-use guide](https://cardbooru.com/how-to-use). The Cardbooru Desktop editor is optional.

Designed for ComfyUI portable on Windows. Comfy Desktop compatibility is being tested.

Use this extension on a trusted ComfyUI installation. Card library paths refer to folders on the ComfyUI server, and local comparison snapshots may contain prompts and file paths.

## Installation

Extract the package as `ComfyUI-Cardbooru` inside your active ComfyUI installation's `custom_nodes` directory, or run this from that directory:

```powershell
git clone https://github.com/pyupi-labs/ComfyUI-Cardbooru.git
```

Restart ComfyUI and reload the browser with **Ctrl+F5** after installation or updates. Replace older installations named `cardbooru_nodes` to avoid duplicate registrations.

## Tools

Find these nodes under **Cardbooru / Tools**. Expand a node to see its guide.

<details>
<summary><strong>Cardbooru · Positive + Negative</strong></summary>

Select a character card and output separate positive and negative `STRING` prompts. A card without a negative prompt returns an empty negative string.

1. Set `library_root` to your cards folder on the ComfyUI server. Subfolders are included; a full PNG path uses its parent folder.
2. Open **Library** to search by character, variant, or series. You can also drop an existing card from that library onto the node.
3. Use the arrows to switch variants. **Base** jumps to the Base variant when available.
4. Connect the outputs to your text encoders. Local prompt edits are saved with the workflow; the card PNG is unchanged.

| Control | Behavior |
| --- | --- |
| `use_edited_positive` / `use_edited_negative` | Use the editor text when enabled; use the card's embedded prompt when disabled. |
| Reset Positive / Negative | Restore the corresponding embedded prompt. |
| Refresh | Reread the card and replace local prompt edits. |
| Delete | Clear the selected card and prompts without deleting the PNG or library path. |
| `use_copyright` | Insert the lowercase series tag after the character tag. Disabled by default. |

The positive switch is displayed as `use_edited_positive`; its internal input name is `use_edited_prompt`. Edited-prompt switches start enabled in the card nodes.

Embedded card labels take priority over filenames. Spaces and legacy underscores are supported. Identical copies appear once; cards with conflicting prompts for the same identity are excluded with a warning.

</details>

<details>
<summary><strong>Cardbooru · Positive</strong></summary>

Select a card and output only its positive `STRING` prompt. Use this when your workflow supplies the negative prompt separately.

Library browsing, variant switching, prompt editing, reset, refresh, delete, and `use_copyright` work as described in **Positive + Negative** above.

</details>

<details>
<summary><strong>Cardbooru · Control Panel</strong></summary>

Connect **Load Diffusion Model** to the panel's `model` input, and connect `steps`, `cfg`, and `denoise` to your sampler. Keep the model connected to the sampler as usual.

Choose **Recommend** or **Maximum** to fill steps and CFG for a supported model. Both values remain editable. Switching models or presets applies the corresponding settings; a missing preset falls back to Recommend. Models without presets use manual settings.

Examples (steps / CFG):

| Model | Recommend | Maximum |
| --- | --- | --- |
| Anima Base v1.0 | 30 / 4 | 50 / 5 |
| Anima Turbo v1.2b | 8 / 1 | 12 / 1 |

[See all supported models and versions](docs/supported-models.md).

Click **?** in the title for the searchable model list. Green checks indicate presets; yellow warnings indicate no presets. Hover or click a status icon to see its settings. The information icon opens the model's Civitai version.

The panel matches local SHA256 hashes against its built-in catalog, regardless of filename. The first hash scan can take a moment. Identification runs locally. Unrecognized models use manual settings. [Identification and cache details](docs/supported-models.md#identification-and-cache).

`denoise` defaults to **1.0** and is editable from **0.0 to 1.0**. Set it separately for Hires Fix refinement. Automatic identification is designed for the core diffusion-model loader; other loaders can use manual steps and CFG.

</details>

<details>
<summary><strong>Cardbooru · Image Size</strong></summary>

Output integer `width` and `height` values for a latent image node. This node sets dimensions; it does not resize an image.

| Control | Behavior |
| --- | --- |
| `width` / `height` | Enter exact pixel dimensions. |
| `megapixel` | Scale both dimensions while keeping the selected aspect ratio; values use 0.1 MP increments. |
| `aspect_ratio` | Choose a named ratio or keep Custom proportions. |
| `divisible_by` | Round MP scaling to 8, 16, 32 (default), or 64. Changing it also aligns the current dimensions. |
| Presets | Choose a first-pass size from Speed, Good, Okay, or Heavy. |
| Swap Resolution | Exchange width and height. |
| `use_image_size` | Read the connected IMAGE's exact dimensions when the workflow executes. |

Manual dimensions, original presets, and dimensions read from images stay exact until MP scaling or a divisor change. Rounding can slightly change the actual MP and ratio; the chosen target ratio is retained across repeated scaling and workflow saves.

Selecting a ratio uses the smallest matching preset, including rotated sizes: **3:4 → 768 × 1024**, **2:3 → 832 × 1248**. Other ratios use calculated references near or below 1 MP with dimensions divisible by 32. These are practical starting points, not official model buckets.

Preset rows show the ratio, first-pass dimensions, reference **1.25×** dimensions, and first-pass MP. Selecting a row applies only the first-pass size; upscaling remains a separate workflow step. See the [Anima model card](https://huggingface.co/circlestone-labs/Anima#user-content-generation-settings) for model guidance.

With an IMAGE connected and `use_image_size = true`, the outputs and fields update after execution. Manual edits, MP changes, ratio selection, presets, and Swap Resolution disable that switch; enable it again to read an image on the next run. With no image connected, the manual dimensions are used.

</details>

<details>
<summary><strong>Cardbooru · Tile Calculator</strong></summary>

Calculate integer `tile_width` and `tile_height` for Ultimate SD Upscale without loading a model or resizing an image, and pass through the selected FLOAT `upscale_by`.

- Connect an IMAGE from the stage **before** USDU, or enter `width` and `height` in the advanced controls (both default to 1024; set either to 0 to require an image). A connected image takes precedence over both dimensions. You can also connect width/height from **Image Size**.
- Connect all three outputs (`upscale_by`, `tile_width`, `tile_height`) to the corresponding USDU inputs (convert `upscale_by` to an input if needed). The multiplier defaults to 2.0. Match `tile_padding` separately (default 32). The compact summary shows the recommended tile resolution, its megapixels and estimated redraw grid.
- Set the nominal tile bounds (768–1536 by default), alignment (8 by default, also supports stronger multiples such as 32 or 64), and choose square or rectangular tiles. Incompatible limits produce a clear error.

| Optimization | Behavior |
| --- | --- |
| Performance | Minimize redraw count, then estimated total sampling area. |
| Balanced (default) | Balance redraw count, total sampling area and per-tile area; softly favor the 1–1.6 MP range for uniform sampling. |
| Quality | Minimize redraw count, then favor larger useful tiles with up to 15% extra nominal grid coverage preferred; penalize thin partial tiles. |

Example: 960 × 1344, upscale 2.0, padding 32, with Balanced and square tiles disabled, produces **960 × 1344** tiles and a **2 × 2** grid (4 redraws). The estimated uniform sampling size is 992 × 1376 (~1.36 MP). Square Balanced chooses 960 × 960 (6 redraws), reducing per-tile sampling area.

The calculator follows [Ultimate SD Upscale FLS + LLLite](https://github.com/Lebensignal/ComfyUI-UltimateSDUpscale-FLS-LLLite) (verified against commit 31f3051): the target dimensions are rounded **up** to multiples of 8, grid dimensions are ceiling divisions by nominal tile size, and uniform sampling dimensions are each tile dimension plus padding rounded up to 8. Padding adds context without changing grid stride; non-uniform sampling can use differently sized crops. The count excludes seam-fix passes and assumes redraw is enabled; it is per image, not a batch total.

[Anima](https://huggingface.co/circlestone-labs/Anima#user-content-generation-settings) resolution guidance informs the Balanced heuristic, but does not prescribe a tile-resolution optimum. The 1–1.6 MP preference is a practical Cardbooru choice, not a published Tile Repair requirement. The nominal maximum does not cap padded sampling dimensions. Tune bounds and padding for your diffusion model and available VRAM; the separate pixel upscaler does not determine this diffusion tile grid. Actual memory and quality are not guaranteed.

With no image and no manual source dimensions, the summary asks you to connect an image. Valid manual inputs show an immediate estimate. A direct IMAGE connection from **Load Image + Prompts** also updates the estimate automatically when its selected file or calculator settings change, reusing the loader's metadata read. The source dimensions also update the unlinked width and height controls; when the image is disconnected, these retain the last detected dimensions for manual adjustment. Other linked values and image-producing nodes require execution. The final calculation always uses the actual IMAGE tensor dimensions, not the header estimate. Click **?** for help.

</details>

<details>
<summary><strong>Cardbooru · Image Selector</strong></summary>

Send the last available image stage, or all available stages, to a single save node.

For example, connect generation to `image_1`, Hires Fix to `image_2`, and the final detailer to `image_3`. These stages are only an example: connect any IMAGE outputs in the order that suits your workflow, placing later stages in higher-numbered inputs. Connecting the last socket adds another IMAGE input automatically. Groups are optional: priority follows input numbers, not completion time.

| `save_all` | Output |
| --- | --- |
| **false** (default) | Only the last available stage: bottommost input first. |
| **true** | All available stages, in input order. |

Connect the `image` output to **[Save Image Extended](https://github.com/audioscavenger/save-image-extended-comfyui)** (recommended), **Save Image**, or your preferred IMAGE save node. The save node handles files and metadata. Complete batches and different resolutions are preserved without image copies. Bypass references to the exact same batch are only sent once in All mode.

Click **?** in the title for the short guide. Its resizable panel stays beside the node while panning or zooming.

Mute removes connections; Bypass may forward an earlier compatible image. The selector cannot repair an active stage whose required inputs are missing. [Execution, compatibility, and memory details](docs/image-selector.md).

</details>

<details>
<summary><strong>Cardbooru · Load Image + Prompts</strong></summary>

Choose an input image or use **Choose file to upload**. Output `IMAGE`, `MASK`, positive `STRING`, and negative `STRING`. The mask can remain disconnected.

Prompts load automatically with the image. Edits are used automatically; `replace_underscores`, `preserve_score_tags`, and `clean_commas` apply to both prompt outputs. **Refresh** rereads metadata and replaces local edits, **Preview** shows the last executed prompts, and **Delete** clears the selection and prompt fields.

Supports ComfyUI `prompt` metadata and A1111 `parameters`. Prompt reconstruction follows supported text and conditioning nodes, including current and legacy Cardbooru node IDs. For images with multiple sampling stages, open advanced options and set `sampler_id` to a stage shown in the status. Unsupported nodes or missing metadata can limit recovery; saved Cardbooru text may be reported as a snapshot.

Images can be used with or without saved prompts. If prompt metadata cannot be reconstructed, the status shows a warning and the image still loads. Manual positive and negative edits work independently; without a successful metadata read, any prompt you have not edited returns an empty string.

When the loader executes, it records its resolved prompts in the PNG metadata provided to save nodes. If ComfyUI reuses cached outputs or the save node does not preserve extra metadata, this record may be missing; prompt reconstruction then depends on the saved graph and available widget text.

</details>

<details>
<summary><strong>Cardbooru · Eye of Sauron (Beta)</strong></summary>

**Experimental (beta):** This node is still under development. Some changes may not be detected.

Compare the current workflow against a reference without connecting the node to anything.

- Select a saved ComfyUI workflow, import a PNG/JSON with **Upload from...**, or choose **Create checkpoint** to capture the current state, including unsaved changes.
- Checkpoints and imports are fixed comparison references. Creating or overwriting a checkpoint keeps the reference chooser open and selects the checkpoint. **Overwrite checkpoint** updates that baseline; **Refresh** does not overwrite it.
- **Log** shows detected changes (green: unchanged, yellow: changes/additions, red: removals/replacements or errors). Checks run when execution starts and ends; **Refresh** also reloads a linked saved workflow after you save it.
- **Settings** lets you exclude nodes by type, title, color or group. KSampler seeds are ignored in randomize, increment and decrement modes, but tracked in fixed mode.

The optional animated eye displays the latest watch state without text or additional controls: gray **Idle** (no reference), green **Normal** (unchanged), yellow **Warning** (changes or additions), red **Critical** (removals, replacements or comparison errors), blue **Scanning** (reading or comparing), orange **Vigilance** (a clean referenced workflow is running), and purple **Fury** (an execution error reported for this workflow). Existing warnings and critical changes take precedence over Vigilance. Fury remains until the next run or a successful execution; cancellations and errors in other workflows do not trigger it. Errors rejected before execution begins are not currently detected by the eye.

Use **show_tamagotchi** to hide or restore the eye. With **link_tamagotchi** enabled (default), the eye stays inside the node and its frame adapts to the node color. Disable linking to display the same animated eye in the lower-left corner of the active workflow, with a rounded shell matching the node color. It fades out when the pointer crosses it without blocking workflow interactions. If multiple eyes are detached in the same workflow, the first occupies the corner. The setting is saved with the workflow, and hiding the eye does not disable comparisons or the Log.

**Manage cache** lists local references, their creation dates and storage sizes. You can reuse or hold **Delete** to permanently remove any reference, even one in use. **Delete selection** only unlinks it; **Delete checkpoint** removes its cached file. Both actions keep the chooser open. Use **Back** in Manage cache to return to the chooser. Save your workflow to retain its selected reference.

Snapshots are stored in ComfyUI's `user/cardbooru/eye-of-sauron/` directory, outside the custom node installation. Deleting a cached reference can break links in saved or exported workflows. There is no automatic cleanup.

The comparison focuses on node IDs, types and widget values, not all links, bypass/mute states or canvas edits. Click **?** for more information.

</details>

## Text

Find these nodes under **Cardbooru / Text**.

<details>
<summary><strong>Concatenate · Clean</strong></summary>

Join two strings and clean the result automatically. The default `delimiter` is `,`. Clear it if you want to concatenate inputs that already contain their separators.

Converts underscores to spaces, preserves `score_1` through `score_9`, removes empty comma fields, and merges character-count tags. All cleanup options are enabled; use **Clean Advanced** to change them.

| Input | Output |
| --- | --- |
| `1girl, mei mei, 1girl, 1girl` | `3girls, mei mei` |
| `2girls, 1girl, 1girl` | `2girls` |
| `2boys, 2boys, 1other, 1other` | `2boys, 2others` |

Explicit plural counts take priority. Identical plurals collapse; different totals such as `2girls, 3girls` stay separate. Weighted counts, nested expressions, prose, and other repeated tags are outside this count pass.

**Preview** shows the exact last executed text. Hover over text or its source label to highlight both. Character blocks use distinct color families and cycle through four shades for repeated characters; Positive and Negative sources select matching palettes. **Copy** copies the plain executed text. [Preview colors and source tracking](docs/concatenate-preview.md).

</details>

<details>
<summary><strong>Concatenate · Clean Advanced</strong></summary>

Join two strings with the same underscore conversion and preview as **Clean**, with independent cleanup switches:

| Switch | Enabled behavior |
| --- | --- |
| `preserve_score_tags` | Keep `score_1` through `score_9` unchanged during underscore conversion. |
| `clean_commas` | Remove empty top-level comma fields and trim tag boundaries. |
| `merge_character_counts` | Merge repeated singular counts and handle explicit plurals as described above. |

All switches default to **true**. The default delimiter is `,`; change or clear it as needed. Changes appear in **Preview** after the workflow runs again. [Preview colors and source tracking](docs/concatenate-preview.md).

</details>

<details>
<summary><strong>Concatenate · x3</strong></summary>

Join three strings in **A → B → C** order with one delimiter between inputs (`,` by default). Text and empty inputs are preserved.

For cleanup, connect the output to **Clean** or **Clean Advanced** and leave that node's second input and delimiter empty.

</details>

<details>
<summary><strong>Concatenate · x4</strong></summary>

Join four strings in **A → B → C → D** order with one delimiter between inputs (`,` by default). Text and empty inputs are preserved.

For cleanup, connect the output to **Clean** or **Clean Advanced** and leave that node's second input and delimiter empty.

</details>

## Older workflows

Older names and internal IDs are supported and migrated when loading workflows, including nested subgraphs and legacy groups. Saving keeps the current IDs while preserving values, connections, and custom titles.

The deprecated **Anima 3** and **Anima 3 Advanced** nodes remain available for existing workflows. For new workflows, use **x3 → Clean / Clean Advanced**.

[Node ID mapping and migration details](docs/workflow-compatibility.md).

## Reporting issues

Include your ComfyUI and frontend versions, the affected node, steps to reproduce, and relevant error messages.

## License

Copyright (C) 2026 pyupi-labs. ComfyUI-Cardbooru is licensed under the [GNU General Public License v3.0](LICENSE) (GPL-3.0-only).

If you use Cardbooru in your workflows or tutorials, a mention and a link to this repository are appreciated. This credit request is optional.
