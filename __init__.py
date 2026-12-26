"""Independent Cardbooru positive and dual-prompt custom nodes."""
import asyncio
import io
import json
import re
from collections import OrderedDict
from pathlib import Path
from threading import RLock

from aiohttp import web
from PIL import Image, ImageOps
from server import PromptServer

from .core import catalog, contained, describe, identity, read_card, read_metadata, resolve_root
from .text_nodes import CardbooruConcatenateClean, CardbooruConcatenateCleanAdvanced
from .text_nodes import CardbooruConcatenateAnima3, CardbooruConcatenateAnima3Advanced
from .text_nodes import CardbooruConcatenateX3, CardbooruConcatenateX4
from .text_nodes import split_prompt_fields
from .image_prompt_node import CardbooruLoadImagePrompts, prepare_prompts
from .control_panel import CardbooruControlPanel, identify_model_file
from .image_size import CardbooruImageSize
from .tile_calculator import CardbooruTileCalculator
from .image_selector import CardbooruImageSelector
from .eye_of_sauron import CardbooruEyeOfSauron, read_png_reference
from .local_storage import CheckpointStore, MAX_CHECKPOINT_BYTES
from .node_ids import register_legacy_nodes

WEB_DIRECTORY = './web'



def with_copyright(prompt, series, enabled, original=''):
    if not enabled:
        return prompt
    tag = series.strip().lower()
    fields = split_prompt_fields(prompt)
    if not tag or any(field.strip().lower() == tag for field in fields):
        return prompt
    character = next((field.strip().lower() for field in split_prompt_fields(original)
                      if field.strip() and not re.fullmatch(r'\d+(?:girls?|boys?|others?)', field.strip(), re.I)), '')
    index = next((i for i, field in enumerate(fields) if character and field.strip().lower() == character), None)
    if index is None:
        index = next((i for i, field in enumerate(fields) if field.strip()
                      and not re.fullmatch(r'\d+(?:girls?|boys?|others?)', field.strip(), re.I)), len(fields) - 1)
    fields.insert(index + 1, tag)
    return ', '.join(field.strip() for field in fields if field.strip())


class CardbooruPositive:
    DESCRIPTION = 'Get the positive prompt from a character card.'
    CATEGORY = 'Cardbooru/Tools'
    FUNCTION = 'positive'
    RETURN_TYPES = ('STRING',)
    RETURN_NAMES = ('positive',)

    @classmethod
    def INPUT_TYPES(cls):
        return {'required': {
            'library_root': ('STRING', {'default': '', 'tooltip': 'Library folder or full card path on the server.'}),
            'card': ('STRING', {'default': '', 'tooltip': 'Relative path of the selected card.'}),
        }, 'optional': {
            'use_edited_prompt': ('BOOLEAN', {'default': True, 'tooltip': 'Use the editable text instead of the embedded card prompt. Editing enables this automatically.'}),
            'use_copyright': ('BOOLEAN', {'default': False, 'tooltip': 'Insert the lowercase card series after the character tag.'}),
            'positive_prompt': ('STRING', {'default': '', 'multiline': True, 'tooltip': 'Edit the positive for this workflow. The card PNG is never modified.'}),
        }}

    def selected_card(self, library_root, card):
        root = resolve_root(library_root)
        if not card:
            raise ValueError('Select a card using Library')
        selected = contained(root, card)
        result = catalog(root)
        chosen = next((c for c in result['cards'] if selected == contained(root, c['path'])
                       or card in c['copies']), None)
        if chosen is None:
            raise ValueError('Card is missing, invalid, or has conflicting duplicates. Refresh the library.')
        return read_card(selected)

    def positive(self, library_root, card, use_edited_prompt=False, positive_prompt='', use_copyright=False):
        if not card:
            return ('',)
        selected = self.selected_card(library_root, card)
        # Validate the card even when using a workflow-local edit.
        if use_edited_prompt:
            if not isinstance(positive_prompt, str):
                raise ValueError('The edited positive prompt must be a string.')
        prompt = positive_prompt if use_edited_prompt else selected['positive']
        return (with_copyright(prompt, selected['series'], use_copyright, selected['positive']),)

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        # Catalog conflicts or selected metadata may have changed outside ComfyUI.
        return float('nan')


class CardbooruPositiveNegative(CardbooruPositive):
    SEARCH_ALIASES = ['Cardbooru', 'Cardbooru Prompts']
    DESCRIPTION = 'Get the positive and negative prompts from a character card.'
    FUNCTION = 'prompts'
    RETURN_TYPES = ('STRING', 'STRING')
    RETURN_NAMES = ('positive', 'negative')

    @classmethod
    def INPUT_TYPES(cls):
        inputs = super().INPUT_TYPES()
        inputs['optional'].update({
            'use_edited_negative': ('BOOLEAN', {'default': True, 'tooltip': 'Use the edited negative instead of card metadata. Editing enables this automatically.'}),
            'negative_prompt': ('STRING', {'default': '', 'multiline': True, 'tooltip': 'Edit the negative for this workflow. Cards without a negative start empty. The PNG is never modified.'}),
        })
        return inputs

    def prompts(self, library_root, card, use_edited_prompt=False, positive_prompt='',
                use_edited_negative=False, negative_prompt='', use_copyright=False):
        if not card:
            return ('', '')
        selected = self.selected_card(library_root, card)
        positive = positive_prompt if use_edited_prompt else selected['positive']
        negative = negative_prompt if use_edited_negative else selected['negative']
        if not isinstance(positive, str) or not isinstance(negative, str):
            raise ValueError('Positive and negative prompts must be strings.')
        return (with_copyright(positive, selected['series'], use_copyright, selected['positive']), negative)


NODE_CLASS_MAPPINGS = {
    'CardbooruEyeOfSauron': CardbooruEyeOfSauron,
    'CardbooruImageSelector': CardbooruImageSelector,
    'CardbooruControlPanel': CardbooruControlPanel,
    'CardbooruImageSize': CardbooruImageSize,
    'CardbooruTileCalculator': CardbooruTileCalculator,
    'CardbooruConcatenateX3': CardbooruConcatenateX3,
    'CardbooruConcatenateX4': CardbooruConcatenateX4,
    'CardbooruPositive': CardbooruPositive,
    'CardbooruPositiveNegative': CardbooruPositiveNegative,
    'CardbooruConcatenateCleanAdvanced': CardbooruConcatenateCleanAdvanced,
    'CardbooruConcatenateClean': CardbooruConcatenateClean,
    'CardbooruConcatenateAnima3': CardbooruConcatenateAnima3,
    'CardbooruConcatenateAnima3Advanced': CardbooruConcatenateAnima3Advanced,
    'CardbooruLoadImagePrompts': CardbooruLoadImagePrompts,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    'CardbooruImageSelector': 'Cardbooru · Image Selector',
    'CardbooruEyeOfSauron': 'Cardbooru · Eye of Sauron',
    'CardbooruControlPanel': 'Cardbooru · Control Panel',
    'CardbooruTileCalculator': 'Cardbooru · Tile Calculator',
    'CardbooruImageSize': 'Cardbooru · Image Size',
    'CardbooruConcatenateX3': 'Concatenate · x3',
    'CardbooruConcatenateX4': 'Concatenate · x4',
    'CardbooruPositive': 'Cardbooru · Positive',
    'CardbooruPositiveNegative': 'Cardbooru · Positive + Negative',
    'CardbooruConcatenateCleanAdvanced': 'Concatenate · Clean Advanced',
    'CardbooruConcatenateClean': 'Concatenate · Clean',
    'CardbooruConcatenateAnima3': 'Concatenate · Anima 3',
    'CardbooruConcatenateAnima3Advanced': 'Concatenate · Anima 3 Advanced',
    'CardbooruLoadImagePrompts': 'Cardbooru · Load Image + Prompts',
}

register_legacy_nodes(NODE_CLASS_MAPPINGS, NODE_DISPLAY_NAME_MAPPINGS)
# Python callers of earlier versions retain the same behavior.
CardbooruPrompts = CardbooruPositiveNegative


def root_for(request):
    return resolve_root(request.query.get('root', ''))


@PromptServer.instance.routes.get('/cardbooru/model-info')
async def model_info(request):
    try:
        result = await asyncio.to_thread(identify_model_file, request.query.get('filename', ''))
        return web.json_response(result, headers={'Cache-Control': 'no-store'})
    except (ValueError, OSError) as exc:
        return web.json_response({'error': str(exc)}, status=400, headers={'Cache-Control': 'no-store'})


@PromptServer.instance.routes.get('/cardbooru/image-prompts')
async def image_prompts(request):
    try:
        query = request.query
        result = await asyncio.to_thread(prepare_prompts, query.get('image', ''),
            sampler_id=query.get('sampler_id', ''),
            replace_underscores=query.get('replace_underscores', 'true') == 'true',
            preserve_score_tags=query.get('preserve_score_tags', 'true') == 'true',
            clean_commas=query.get('clean_commas', 'true') == 'true', include_image_size=True)
        return web.json_response(result, headers={'Cache-Control': 'no-store'})
    except (ValueError, OSError, TypeError, KeyError, AttributeError) as exc:
        return web.json_response({'error': str(exc)}, status=400, headers={'Cache-Control': 'no-store'})


@PromptServer.instance.routes.get('/cardbooru/library')
async def library(request):
    try:
        refresh = request.query.get('refresh') == '1'
        if refresh:
            with _thumbnail_lock:
                _thumbnails.clear()
        result = await asyncio.to_thread(catalog, root_for(request), refresh=refresh)
        supplied = Path(request.query.get('root', '').strip().strip('"')).expanduser()
        if supplied.is_file() and supplied.suffix.lower() == '.png':
            requested = supplied.resolve().relative_to(Path(result['root'])).as_posix()
            result['initial_card'] = next((c['path'] for c in result['cards']
                                           if requested in c['copies']), '')
        return web.json_response(result, headers={'Cache-Control': 'no-store'})
    except (ValueError, OSError) as exc:
        return web.json_response({'error': str(exc)}, status=400)


@PromptServer.instance.routes.post('/cardbooru/workflow-reference')
async def workflow_reference(request):
    limit = 32 * 1024 * 1024
    try:
        if request.content_length is not None and request.content_length > limit:
            raise ValueError('PNG file is too large (maximum 32 MB).')
        data = bytearray()
        async for part in request.content.iter_chunked(65536):
            data.extend(part)
            if len(data) > limit:
                raise ValueError('PNG file is too large (maximum 32 MB).')
        return web.json_response(await asyncio.to_thread(read_png_reference, data))
    except (OSError, SyntaxError, ValueError, RecursionError, Image.DecompressionBombError) as exc:
        return web.json_response({'error': str(exc)}, status=400)


def checkpoint_store(request):
    import folder_paths
    profile = PromptServer.instance.user_manager.get_request_user_id(request)
    return CheckpointStore(folder_paths.get_user_directory(), profile)


@PromptServer.instance.routes.post('/cardbooru/checkpoint')
async def save_checkpoint(request):
    try:
        limit = MAX_CHECKPOINT_BYTES + 1024
        if request.content_length is not None and request.content_length > limit:
            raise ValueError('The maximum checkpoint size is 32 MB.')
        data = bytearray()
        async for part in request.content.iter_chunked(65536):
            data.extend(part)
            if len(data) > limit:
                raise ValueError('The maximum checkpoint size is 32 MB.')
        body = json.loads(data)
        if not isinstance(body, dict):
            raise ValueError('Invalid checkpoint request.')
        store = await asyncio.to_thread(checkpoint_store, request)
        checkpoint_id = await asyncio.to_thread(store.save, body.get('snapshot'), body.get('id'), body.get('name'), body.get('kind'))
        name = await asyncio.to_thread(store.reference_name, checkpoint_id)
        return web.json_response({'id': checkpoint_id, 'name': name}, headers={'Cache-Control': 'no-store'})
    except KeyError:
        return web.json_response({'error': 'Unknown ComfyUI user.'}, status=403)
    except (OSError, ValueError, RecursionError) as exc:
        return web.json_response({'error': str(exc)}, status=400)


@PromptServer.instance.routes.get('/cardbooru/checkpoint/{checkpoint_id}')
async def get_checkpoint(request):
    try:
        store = await asyncio.to_thread(checkpoint_store, request)
        snapshot = await asyncio.to_thread(store.read, request.match_info['checkpoint_id'])
        return web.json_response(snapshot, headers={'Cache-Control': 'no-store'})
    except KeyError:
        return web.json_response({'error': 'Unknown ComfyUI user.'}, status=403)
    except FileNotFoundError:
        return web.json_response({'error': 'The saved reference is missing. Choose or create another reference.'}, status=404)
    except (OSError, ValueError, RecursionError) as exc:
        return web.json_response({'error': str(exc)}, status=400)


@PromptServer.instance.routes.get('/cardbooru/checkpoints')
async def list_checkpoints(request):
    try:
        store = await asyncio.to_thread(checkpoint_store, request)
        return web.json_response(await asyncio.to_thread(store.list), headers={'Cache-Control': 'no-store'})
    except KeyError:
        return web.json_response({'error': 'Unknown ComfyUI user.'}, status=403)
    except (OSError, ValueError, RecursionError) as exc:
        return web.json_response({'error': str(exc)}, status=400)


@PromptServer.instance.routes.post('/cardbooru/checkpoint/delete')
async def delete_checkpoint(request):
    try:
        body = await request.json()
        if not isinstance(body, dict):
            raise ValueError('Invalid cache deletion request.')
        store = await asyncio.to_thread(checkpoint_store, request)
        await asyncio.to_thread(store.delete, body.get('id'), body.get('modified'))
        return web.json_response({'deleted': True}, headers={'Cache-Control': 'no-store'})
    except KeyError:
        return web.json_response({'error': 'Unknown ComfyUI user.'}, status=403)
    except FileNotFoundError:
        return web.json_response({'error': 'Reference is no longer in the cache.'}, status=404)
    except (OSError, ValueError, RecursionError) as exc:
        return web.json_response({'error': str(exc)}, status=400)


@PromptServer.instance.routes.post('/cardbooru/match')
async def match(request):
    try:
        # The drop is inspected in memory, never copied into the library.
        if request.content_length is not None and request.content_length > 32 * 1024 * 1024:
            raise ValueError('PNG file is too large (maximum 32 MB)')
        data = bytearray()
        async for part in request.content.iter_chunked(65536):
            data.extend(part)
            if len(data) > 32 * 1024 * 1024:
                raise ValueError('PNG file is too large (maximum 32 MB)')
        target = describe(read_metadata(io.BytesIO(data)), request.query.get('name', 'card.png'))
        result = await asyncio.to_thread(catalog, root_for(request))
        found = next((c for c in result['cards'] if identity(c) == identity(target)), None)
        if found is None:
            raise ValueError('Card not found or has conflicting duplicates. Set library_root to its original folder and refresh.')
        return web.json_response({'card': found})
    except (ValueError, OSError, TypeError, AttributeError) as exc:
        return web.json_response({'error': str(exc)}, status=400)


_thumbnails = OrderedDict()
_thumbnail_lock = RLock()


def thumbnail(path):
    stat = path.stat()
    key = (str(path), stat.st_mtime_ns, stat.st_size, stat.st_ctime_ns)
    with _thumbnail_lock:
        if key in _thumbnails:
            _thumbnails.move_to_end(key)
            return _thumbnails[key]
    with Image.open(path) as image:
        # Pillow uses nearest-neighbor resizing for palette-mode images.
        image = ImageOps.exif_transpose(image).convert('RGBA')
        image.thumbnail((320, 448), Image.Resampling.LANCZOS)
        output = io.BytesIO()
        image.save(output, format='PNG')
    with _thumbnail_lock:
        _thumbnails[key] = output.getvalue()
        while len(_thumbnails) > 128:
            _thumbnails.popitem(last=False)
    return output.getvalue()


@PromptServer.instance.routes.get('/cardbooru/thumbnail')
async def preview(request):
    try:
        path = contained(root_for(request), request.query.get('card', ''))
        # Only expose validated cards, not arbitrary images outside the catalog format.
        await asyncio.to_thread(read_card, path)
        if request.query.get('full') == '1':
            return web.FileResponse(path, headers={'Content-Type': 'image/png', 'Cache-Control': 'no-cache'})
        data = await asyncio.to_thread(thumbnail, path)
        return web.Response(body=data, content_type='image/png', headers={'Cache-Control': 'no-store'})
    except (ValueError, OSError, TypeError, AttributeError) as exc:
        return web.json_response({'error': str(exc)}, status=400)
