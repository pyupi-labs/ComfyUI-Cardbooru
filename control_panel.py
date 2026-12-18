"""Sampler settings selected by filename, with cached SHA256 identification."""

import hashlib
import json
from pathlib import Path, PureWindowsPath
from threading import RLock
import time
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen


ANIMA_PRESETS = {
    'anima-base-v1.0.safetensors': {'Recommend': (30, 4.0), 'Maximum': (50, 5.0)},
    'anima-aesthetic-v1.1.safetensors': {'Recommend': (30, 4.0), 'Maximum': (50, 5.0)},
    'anima-turbo-v1.1.safetensors': {
        'Recommend': (8, 1.0), 'Maximum': (12, 1.0),
    },
    'anima-turbo-v1.2b.safetensors': {
        'Recommend': (8, 1.0), 'Maximum': (12, 1.0),
    },
}

SUPPORTED_MODELS = [
    {'name': 'Anima Aesthetic v1.1', 'filename': 'anima-aesthetic-v1.1.safetensors',
     'sha256': '3c1868387a3a1ff504bbb87c33678321965ead381fcf87afbd0264daa600c082',
     'url': 'https://civitai.com/models/2458426/anima?modelVersionId=3126581'},
    {'name': 'Anima Base v1.0', 'filename': 'anima-base-v1.0.safetensors',
     'sha256': 'bd43b7cffe1ed1153d9c41e7beb2f18cb1273eafbaa3af3edd6a173dc90a006e',
     'url': 'https://civitai.com/models/2458426/anima?modelVersionId=2945208'},
    {'name': 'Anima Turbo v1.1', 'filename': 'anima-turbo-v1.1.safetensors',
     'sha256': 'fba11953276b57edf59d1dc4f1857ac05aa079c56f982b4d7c20298d57d3f7eb',
     'url': 'https://civitai.com/models/2458426/anima?modelVersionId=3263843'},
    {'name': 'Anima Turbo v1.2b', 'filename': 'anima-turbo-v1.2b.safetensors',
     'sha256': '15e47432107d9786008f9f0e0825b84db65f5b1a83f9cb6bdae08bd612abc25e',
     'url': 'https://civitai.com/models/2458426/anima?modelVersionId=3499121'},
]


def civitai_identity(data, digest):
    """Keep only identity fields; never infer sampler settings from a model name."""
    files = data.get('files', [])
    match = next((file for file in files if isinstance(file, dict) and
                  str(file.get('hashes', {}).get('SHA256', '')).lower() == digest), None)
    if not match or type(data.get('id')) is not int or type(data.get('modelId')) is not int:
        raise ValueError('Civitai did not return a matching file.')
    version, model_id = data['id'], data['modelId']
    known = next((model for model in SUPPORTED_MODELS if match.get('type') == 'Model'
                  and urlsplit(model['url']).path.split('/')[2] == str(model_id)
                  and parse_qs(urlsplit(model['url']).query).get('modelVersionId') == [str(version)]), None)
    # Preserve the source names, separating model and version with one space.
    names = [str(value).strip() for value in (data.get('model', {}).get('name'), data.get('name')) if value]
    return {
        'name': known['name'] if known else (' '.join(names) or str(match['name']))[:1024],
        'name_format': 3,
        'filename': str(match.get('name', ''))[:512],
        'url': f'https://civitai.com/models/{model_id}?modelVersionId={version}',
        'preset_filename': known['filename'] if known else None,
        'sha256': digest,
    }


def fetch_civitai_identity(digest):
    # Official model-file hashes from Civitai's version API; renamed known files work offline.
    known = next((model for model in SUPPORTED_MODELS if model['sha256'] == digest), None)
    if known:
        return dict(known, preset_filename=known['filename'], name_format=3)
    request = Request('https://civitai.com/api/v1/model-versions/by-hash/' + digest,
                      headers={'User-Agent': 'Cardbooru-ControlPanel', 'Accept': 'application/json'})
    try:
        with urlopen(request, timeout=15) as response:
            body = response.read(4 * 1024 * 1024 + 1)
        if len(body) > 4 * 1024 * 1024:
            raise ValueError('Civitai response is too large.')
        return civitai_identity(json.loads(body), digest)
    except HTTPError as exc:
        if exc.code == 404:
            return None
        raise


class ModelIdentityCache:
    """Hash renamed files once; persist identities separately from workflow data."""
    def __init__(self, cache_file=None, fetch=fetch_civitai_identity):
        self.cache_file = Path(cache_file) if cache_file else None
        self.fetch = fetch
        self.lock = RLock()
        self.files = {}
        self.hashes = {}
        try:
            if self.cache_file and self.cache_file.stat().st_size < 4 * 1024 * 1024:
                data = json.loads(self.cache_file.read_text(encoding='utf-8'))
                if isinstance(data.get('files'), dict) and isinstance(data.get('hashes'), dict):
                    self.files = {key: entry for key, entry in data['files'].items()
                                  if isinstance(entry, dict) and isinstance(entry.get('hash'), str)
                                  and isinstance(entry.get('signature'), list)}
                    self.hashes = {key: entry for key, entry in data['hashes'].items()
                                   if isinstance(entry, dict) and isinstance(entry.get('expires'), (int, float))
                                   and (entry.get('identity') is None or isinstance(entry.get('identity'), dict))}
                    # Refresh older version-only labels once, retaining the expensive file hash.
                    for record in self.hashes.values():
                        if isinstance(record, dict) and record.get('identity') and record['identity'].get('name_format') != 3:
                            record['expires'] = 0
        except (OSError, ValueError, TypeError, AttributeError):
            pass

    @staticmethod
    def signature(path):
        stat = path.stat()
        return [stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns]

    def save(self):
        if not self.cache_file:
            return
        try:
            self.cache_file.parent.mkdir(parents=True, exist_ok=True)
            temporary = self.cache_file.with_suffix('.tmp')
            data = {
                'description': (
                    'Generated by ComfyUI-Cardbooru Control Panel. This local cache links model paths '
                    'and SHA-256 hashes with model identity metadata to avoid repeated scans and lookups. '
                    'ComfyUI stores it in user/cardbooru/control-panel so it can be reused after updates. '
                    'The cache contains no model weights or executable code.'
                ),
                'files': self.files,
                'hashes': self.hashes,
            }
            temporary.write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
            temporary.replace(self.cache_file)
        except OSError:
            pass  # Read-only user folders still get an in-memory cache.

    def cached(self, path):
        path = Path(path).resolve()
        # Execution must not wait for another model's multi-GB hash scan.
        if not self.lock.acquire(blocking=False):
            return None
        try:
            entry = self.files.get(str(path), {})
            if entry.get('signature') == self.signature(path):
                return self.hashes.get(entry.get('hash'), {}).get('identity')
        except OSError:
            pass
        finally:
            self.lock.release()
        return None

    def identify(self, path):
        path = Path(path).resolve()
        known = next((model for model in SUPPORTED_MODELS if model['filename'] == path.name.casefold()), None)
        if known:
            return dict(known, preset_filename=known['filename'], source='filename')
        with self.lock:
            signature = self.signature(path)
            entry = self.files.get(str(path), {})
            digest = entry.get('hash') if entry.get('signature') == signature else None
            if not digest:
                sha = hashlib.sha256()
                with path.open('rb') as stream:
                    for block in iter(lambda: stream.read(4 * 1024 * 1024), b''):
                        sha.update(block)
                if signature != self.signature(path):
                    raise ValueError('Model changed while its hash was calculated. Reconnect it to retry.')
                digest = sha.hexdigest()
                self.files[str(path)] = {'signature': signature, 'hash': digest}
            record = self.hashes.get(digest, {})
            if not record or record.get('expires', 0) < time.time():
                try:
                    identity = self.fetch(digest)
                    record = {'identity': identity, 'expires': time.time() + (30 * 86400 if identity else 86400)}
                except (OSError, ValueError, TypeError, KeyError, AttributeError):
                    # Retry temporary network failures later, without hammering the API.
                    record = {'identity': None, 'expires': time.time() + 60, 'unavailable': True}
                self.hashes[digest] = record
            # Bound cache size; it stores only small identity records, never model copies.
            self.files = dict(list(self.files.items())[-512:])
            self.hashes = dict(list(self.hashes.items())[-512:])
            self.save()
            return dict(record['identity'], source='hash') if record.get('identity') else {
                'name': path.stem, 'filename': path.name, 'preset_filename': None,
                'sha256': digest, 'unavailable': record.get('unavailable', False), 'source': 'unknown'}


_identity_cache = None
_identity_cache_lock = RLock()


def model_identity_cache():
    global _identity_cache
    with _identity_cache_lock:
        if _identity_cache is None:
            import folder_paths
            from .local_storage import model_cache_path
            _identity_cache = ModelIdentityCache(model_cache_path(folder_paths.get_user_directory()))
        return _identity_cache


def identify_model_file(filename):
    import folder_paths
    # Only registered diffusion models are accepted; client paths cannot read arbitrary files.
    if filename not in folder_paths.get_filename_list('diffusion_models'):
        raise ValueError('Select a registered diffusion model.')
    path = folder_paths.get_full_path('diffusion_models', filename)
    if not path:
        raise ValueError('Model file is missing.')
    return model_identity_cache().identify(path)


class CardbooruControlPanel:
    CATEGORY = 'Cardbooru/Tools'
    DESCRIPTION = 'Choose steps, CFG, and denoise. Identify supported Anima models by filename or SHA256.'
    FUNCTION = 'settings'
    RETURN_TYPES = ('INT', 'FLOAT', 'FLOAT')
    RETURN_NAMES = ('steps', 'cfg', 'denoise')

    @classmethod
    def INPUT_TYPES(cls):
        return {'required': {
            'model': ('MODEL', {'tooltip': 'Connect Load Diffusion Model. Automatic presets use filename or SHA256. Use ? for model information. Other models can use manual steps and CFG.'}),
            'preset': (['Recommend', 'Maximum'], {
                'cardbooru_presets': ANIMA_PRESETS, 'cardbooru_models': SUPPORTED_MODELS}),
            'denoise': ('FLOAT', {'default': 1.0, 'min': 0.0, 'max': 1.0, 'step': 0.01}),
        }, 'optional': {
            'steps': ('INT', {'default': 30, 'min': 1, 'max': 10000}),
            'cfg': ('FLOAT', {'default': 4.0, 'min': 0.0, 'max': 100.0, 'step': 0.1}),
        }}

    def settings(self, model, preset, denoise, steps=None, cfg=None):
        if not 0.0 <= denoise <= 1.0:
            raise ValueError('Denoise must be between 0.0 and 1.0.')

        # The core loader stores its source path in the patcher's reload arguments.
        reload_info = getattr(model, 'cached_patcher_init', None)
        args = reload_info[1] if reload_info else ()
        filename = PureWindowsPath(args[0]).name if args and isinstance(args[0], str) else ''
        presets = ANIMA_PRESETS.get(filename.casefold())
        if not presets and args and isinstance(args[0], str):
            try:
                identity = model_identity_cache().cached(args[0])
                presets = ANIMA_PRESETS.get((identity or {}).get('preset_filename'))
            except (ImportError, AttributeError, OSError):
                pass
        if presets:
            if preset not in presets:
                steps, cfg = presets['Recommend']
            else:
                default_steps, default_cfg = presets[preset]
                steps = default_steps if steps is None else steps
                cfg = default_cfg if cfg is None else cfg
        if type(steps) is not int or not 1 <= steps <= 10000:
            raise ValueError('Steps must be an integer between 1 and 10000.')
        if cfg is None or not 0.0 <= cfg <= 100.0:
            raise ValueError('CFG must be between 0.0 and 100.0.')
        return steps, float(cfg), float(denoise)
