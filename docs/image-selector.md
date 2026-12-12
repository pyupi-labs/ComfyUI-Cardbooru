# Image Selector: execution and memory

The selector returns references to the original IMAGE batches. It does not resize, concatenate or copy their pixels, write files, edit metadata, or keep a private image cache. ComfyUI may cache the output reference and keep the image alive until that cache entry is discarded; saving a file does not automatically release it.

`save_all = false` requests the highest-priority available branch first, including its upstream dependencies. `save_all = true` requests all connected stages. Images are returned as a ComfyUI execution list so stages with different resolutions can reach a single save node without resizing. Other preview/save nodes can independently request additional branches.

All mode removes repeated references to the exact same batch, such as those forwarded by Bypass. Different tensors with identical pixels are not compared or deduplicated.

Mute removes connections during ComfyUI prompt construction; Bypass can forward an earlier compatible image, which is accepted as a valid result. The selector cannot repair an active downstream node whose required input was removed by muting an upstream stage, or a bypass chain with no compatible path through IMAGE/LATENT conversions. Keep each optional stage's pass-through path valid. ExecutionBlocker and upstream execution errors retain ComfyUI's normal behavior. If no image remains, the selector reports a clear error.

Resolved empty outputs are skipped using ComfyUI's `EXECUTION_LIST` cache when available (supported by the current portable installation). Older ComfyUI versions without that hidden input support still select connected IMAGE outputs lazily, but cannot distinguish a resolved `None` from an unresolved input.

[Back to the node guide](../README.md#tools)
