"""Read the ComfyUI reference embedded in a PNG."""

import io
import json

from PIL import Image


class CardbooruEyeOfSauron:
    CATEGORY = 'Cardbooru/Tools'
    DESCRIPTION = 'Compare a saved PNG or JSON workflow with the open workflow.'
    FUNCTION = 'inspect'
    RETURN_TYPES = ()

    @classmethod
    def INPUT_TYPES(cls):
        return {'required': {}}

    def inspect(self):
        return ()


def read_png_reference(data):
    with Image.open(io.BytesIO(data), formats=['PNG']) as image:
        metadata = image.text
    for key in ('workflow', 'prompt'):
        try:
            reference = json.loads(metadata.get(key, 'null'))
        except (TypeError, ValueError, RecursionError):
            continue
        if not isinstance(reference, dict):
            continue
        if key == 'workflow' and isinstance(reference.get('nodes'), list):
            return reference
        if key == 'prompt' and reference and all(
            isinstance(node, dict) and isinstance(node.get('class_type'), str)
            and isinstance(node.get('inputs'), dict) for node in reference.values()
        ):
            return reference
    raise ValueError('This PNG has no readable ComfyUI workflow metadata.')
