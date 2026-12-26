"""ComfyUI image loading with server-side prompt reconstruction."""
import hashlib
import json
from pathlib import Path

import folder_paths
from PIL import Image

from .prompt_reader import LOADER_PROMPTS_KEY, read_prompts
from .text_nodes import CardbooruConcatenateCleanAdvanced, clean_prompt_commas

def image_path(image):
    if not image:
        raise ValueError('Select or upload an image.')
    path = Path(folder_paths.get_annotated_filepath(image)).resolve()
    roots = [Path(getattr(folder_paths, name)()).resolve() for name in
             ('get_input_directory', 'get_output_directory', 'get_temp_directory')
             if hasattr(folder_paths, name)]
    if not any(path.is_relative_to(root) for root in roots) or not path.is_file():
        raise ValueError('Select an image inside ComfyUI input, output, or temp folders')
    return path


def image_preview_size(path):
    # Header-only estimate; do not decode pixels or apply a tensor transform.
    # Account for the orientation used by Pillow-based image loaders.
    try:
        with Image.open(path) as image:
            width, height = image.size
            if image.getexif().get(274) in (5, 6, 7, 8):
                width, height = height, width
            return [width, height]
    except (OSError, ValueError, TypeError, SyntaxError, Image.DecompressionBombError):
        return None


def prepare_prompts(image, sampler_id='', replace_underscores=True, preserve_score_tags=True,
                    clean_commas=True, use_edited_positive=False, positive_prompt='',
                    use_edited_negative=False, negative_prompt='', include_image_size=False):
    path = image_path(image)
    if use_edited_positive and use_edited_negative:
        result = dict(positive='', negative='', source='Manual prompt overrides', warnings=[])
    else:
        try:
            result = read_prompts(path, sampler_id.strip())
        except (ValueError, TypeError, AttributeError, KeyError, RecursionError, OSError) as exc:
            # Prompt recovery is optional: an unsupported saved workflow must not
            # prevent loading pixels or using either manual prompt independently.
            result = dict(positive='', negative='', source='Prompt metadata unavailable', warnings=[
                f'Could not recover saved prompts: {exc}',
                'Using manual edits where enabled; other prompt outputs are empty.',
            ])
    if include_image_size:
        result['image_size'] = image_preview_size(path)
    for kind in ('input', 'output', 'temp'):
        getter = getattr(folder_paths, f'get_{kind}_directory', None)
        if getter and path.is_relative_to(Path(getter()).resolve()):
            relative = path.relative_to(Path(getter()).resolve())
            result['preview'] = {'filename': relative.name, 'subfolder': relative.parent.as_posix(), 'type': kind}
            break
    for key, edited, override in [('positive', use_edited_positive, positive_prompt),
                                  ('negative', use_edited_negative, negative_prompt)]:
        text = override if edited else result[key]
        if not isinstance(text, str):
            raise ValueError('Prompt overrides must be strings')
        if replace_underscores:
            text = CardbooruConcatenateCleanAdvanced().concatenate(
                text, preserve_score_tags=preserve_score_tags, clean_commas=False,
                merge_character_counts=False)[0]
        result[key] = clean_prompt_commas(text) if clean_commas else text
    return result


class CardbooruLoadImagePrompts:
    CATEGORY = 'Cardbooru/Tools'
    FUNCTION = 'load_image'
    RETURN_TYPES = ('IMAGE', 'MASK', 'STRING', 'STRING')
    RETURN_NAMES = ('image', 'mask', 'positive', 'negative')
    DESCRIPTION = 'Load an image with optional saved or manually edited prompts. Unreadable prompt metadata is reported as a warning.'

    @classmethod
    def INPUT_TYPES(cls):
        root = Path(folder_paths.get_input_directory())
        files = sorted(p.relative_to(root).as_posix() for p in root.rglob('*')
                       if p.is_file() and p.suffix.lower() in ('.png', '.jpg', '.jpeg', '.webp'))
        return {'required': {
            'image': (['', *files], {'image_upload': True}),
            'replace_underscores': ('BOOLEAN', {'default': True}),
            'preserve_score_tags': ('BOOLEAN', {'default': True}),
            'clean_commas': ('BOOLEAN', {'default': True}),
            'sampler_id': ('STRING', {'default': '', 'advanced': True, 'tooltip': 'Leave empty for automatic selection. If multiple stages exist, enter a sampling source ID shown in the status.'}),
        }, 'optional': {
            'use_edited_positive': ('BOOLEAN', {'default': False}),
            'use_edited_negative': ('BOOLEAN', {'default': False}),
            'positive_prompt': ('STRING', {'default': '', 'multiline': True}),
            'negative_prompt': ('STRING', {'default': '', 'multiline': True}),
        }, 'hidden': {'extra_pnginfo': 'EXTRA_PNGINFO', 'unique_id': 'UNIQUE_ID'}}

    def load_image(self, image, extra_pnginfo=None, unique_id=None, **options):
        prompts = prepare_prompts(image, **options)
        # Delegate tensor/mask conversion and frame handling to the installed ComfyUI.
        from nodes import LoadImage
        pixels, mask = LoadImage().load_image(image)
        if isinstance(extra_pnginfo, dict) and unique_id is not None:
            saved = extra_pnginfo.get(LOADER_PROMPTS_KEY)
            saved = saved if isinstance(saved, dict) else {}
            updated = {**saved, str(unique_id): {key: prompts[key] for key in ('positive', 'negative')}}
            if len(json.dumps(updated)) <= 4 * 1024 * 1024:
                extra_pnginfo[LOADER_PROMPTS_KEY] = updated
        return {'ui': {'positive': [prompts['positive']], 'negative': [prompts['negative']],
                       'image': [image],
                       'status': [prompts['source'] + '\n' + '\n'.join(prompts['warnings'])]},
                'result': (pixels, mask, prompts['positive'], prompts['negative'])}

    @classmethod
    def IS_CHANGED(cls, image, **kwargs):
        digest = hashlib.sha256()
        with image_path(image).open('rb') as stream:
            for block in iter(lambda: stream.read(1024 * 1024), b''):
                digest.update(block)
        return digest.hexdigest()

    @classmethod
    def VALIDATE_INPUTS(cls, image, **kwargs):
        try:
            image_path(image)
            return True
        except (ValueError, OSError) as exc:
            return str(exc)
