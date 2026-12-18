"""Persistent Cardbooru data, outside the custom_nodes installation."""

import json
import os
import re
import tempfile
import time
import uuid
from functools import wraps
from pathlib import Path
from threading import RLock


MAX_CHECKPOINT_BYTES = 32 * 1024 * 1024
REFERENCE_ID = r'(?:[0-9a-f]{12}|[0-9a-f]{32})'
_NAMED_REFERENCE = re.compile(rf'(?:Checkpoint|Import) \(({REFERENCE_ID})\) .+\.json')
_CHECKPOINT_LOCK = RLock()


def _locked(method):
    """Serialize cache mutations and the reads used by them across requests."""
    @wraps(method)
    def call(*args, **kwargs):
        with _CHECKPOINT_LOCK:
            return method(*args, **kwargs)
    return call
_README = {
    'control-panel': '# Control Panel\n\n`model-identities.json` caches model paths, SHA-256 hashes and identification metadata so models do not need to be scanned again. No model weights or executable code are stored. The cache can be rebuilt if deleted.\n',
    'eye-of-sauron': '# Eye of Sauron\n\nEach ComfyUI user profile has a folder of JSON files containing fixed workflow comparison snapshots created from the current workflow or imported from PNG/JSON. They may contain prompt text or local paths. The workflow stores a reference ID rather than a full snapshot. Do not delete files still used by a workflow. Delete selection in the node only removes the reference.\n',
}

_LEGACY_ROOT_READMES = {
    '# Cardbooru\n\nLocal data created by ComfyUI-Cardbooru. It stays here across custom node updates.\n\n- `control-panel/`: model identity cache.\n- `eye-of-sauron/`: saved workflow comparison checkpoints.\n',
    '# Cardbooru\n\nLocal data created by ComfyUI-Cardbooru. It stays here across custom node updates.\n\n- `control-panel/`: model identity cache.\n- `eye-of-sauron/`: saved workflow comparison checkpoints and imported references.\n',
}

_ROOT_README = '''# Cardbooru local data

This folder is created by ComfyUI-Cardbooru and survives custom node updates.

## control-panel/

`model-identities.json` caches model paths, SHA-256 hashes and identification metadata to avoid repeated scans. It contains no model weights or executable code and can be rebuilt if deleted.

## eye-of-sauron/

Each ComfyUI profile has a folder of fixed JSON comparison snapshots, created from the current workflow or imported from PNG/JSON. They may contain prompts and local paths. Workflows store a reference ID, not the full snapshot. Use **Manage cache** to inspect, reuse or manually remove references. **Delete selection** only clears the selected reference. Do not delete files still needed by saved or exported workflows.
'''


def prepare_storage(user_directory):
    root = Path(user_directory) / 'cardbooru'
    root.mkdir(parents=True, exist_ok=True)
    readme = root / 'README.md'
    try:
        if not readme.is_symlink():
            try:
                with readme.open('x', encoding='utf-8') as file:
                    file.write(_ROOT_README)
            except FileExistsError:
                if readme.read_text(encoding='utf-8') in _LEGACY_ROOT_READMES:
                    readme.write_text(_ROOT_README, encoding='utf-8')
    except UnicodeError:
        pass  # Preserve user-authored files.
    for name, text in _README.items():
        directory = root / name
        directory.mkdir(parents=True, exist_ok=True)
        old_readme = directory / 'README.md'
        try:
            if not old_readme.is_symlink() and old_readme.read_text(encoding='utf-8') == text:
                old_readme.unlink()
        except (OSError, UnicodeError):
            pass
    return root


def model_cache_path(user_directory):
    root = Path(user_directory) / 'cardbooru'
    legacy = root / 'model-identities.json'
    target = root / 'control-panel' / legacy.name
    try:
        prepare_storage(user_directory)
        if legacy.is_file() and not target.exists():
            legacy.replace(target)
    except OSError:
        # Preserve access to an existing cache even if migration is not possible.
        if legacy.is_file() and not target.exists():
            return legacy
    return target


class CheckpointStore:
    def __init__(self, user_directory, profile):
        if not isinstance(profile, str) or not re.fullmatch(r'[A-Za-z0-9_-]+', profile):
            raise ValueError('Invalid ComfyUI user profile.')
        self.directory = prepare_storage(user_directory) / 'eye-of-sauron' / profile
        self.workflows_directory = Path(user_directory) / profile / 'workflows'

    def path(self, checkpoint_id):
        if not isinstance(checkpoint_id, str) or not re.fullmatch(REFERENCE_ID, checkpoint_id):
            raise ValueError('Invalid checkpoint ID.')
        legacy = self.directory / (checkpoint_id + '.json')
        matches = [path for path in self.directory.glob(f'* ({checkpoint_id}) *.json')
                   if _NAMED_REFERENCE.fullmatch(path.name)]
        if legacy.exists() or legacy.is_symlink():
            matches.append(legacy)
        if len(matches) > 1:
            raise ValueError('Multiple cache files use the same reference ID.')
        return matches[0] if matches else legacy

    @staticmethod
    def file_id(path):
        if re.fullmatch(REFERENCE_ID, path.stem):
            return path.stem
        match = _NAMED_REFERENCE.fullmatch(path.name)
        return match.group(1) if match else None

    @staticmethod
    def reference_title(checkpoint_id, name, kind):
        # Keep names readable and safe on Windows, including long paths and reserved characters.
        name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', name).strip(' .')
        if kind == 'checkpoint' and name.lower().endswith('.json'):
            name = name[:-5].rstrip(' .')
        name = name.encode('utf-8')[:80].decode('utf-8', errors='ignore').rstrip(' .') or 'Untitled workflow'
        prefix = 'Checkpoint' if kind == 'checkpoint' else 'Import'
        return f'{prefix} ({checkpoint_id}) {name}'

    @staticmethod
    def creation_time(metadata, stat):
        created = metadata.get('created')
        if isinstance(created, (int, float)) and 0 < created < 253402300800:
            return created
        return getattr(stat, 'st_birthtime', stat.st_mtime)

    @_locked
    def reference_name(self, checkpoint_id):
        path = self.path(checkpoint_id)
        if _NAMED_REFERENCE.fullmatch(path.name):
            return path.stem
        record = self.read_record(checkpoint_id)
        metadata = record.get('_cardbooru_reference')
        return metadata.get('name', 'Cached reference') if isinstance(metadata, dict) else 'Cached reference'

    @staticmethod
    def validate(snapshot):
        if not isinstance(snapshot, dict) or snapshot.get('format') not in ('workflow', 'prompt') or not isinstance(snapshot.get('nodes'), list):
            raise ValueError('Invalid workflow checkpoint.')
        for node in snapshot['nodes']:
            if not isinstance(node, dict) or not isinstance(node.get('id'), str) or not isinstance(node.get('type'), str) or not isinstance(node.get('entries'), list):
                raise ValueError('Invalid checkpoint node.')
            if any(not isinstance(entry, (tuple, list)) or len(entry) != 2 or not isinstance(entry[0], str)
                   for entry in node['entries']):
                raise ValueError('Invalid checkpoint widget entries.')
            if 'colors' in node and not (isinstance(node['colors'], list) and all(isinstance(color, str) for color in node['colors'])):
                raise ValueError('Invalid checkpoint node colors.')
            if 'groups' in node and not (isinstance(node['groups'], list) and all(isinstance(group, dict) for group in node['groups'])):
                raise ValueError('Invalid checkpoint groups.')
        return snapshot

    @_locked
    def save(self, snapshot, checkpoint_id=None, name=None, kind=None):
        self.validate(snapshot)
        if checkpoint_id is None:
            # A 12-character ID is readable, and uniqueness is checked within the profile.
            while True:
                checkpoint_id = uuid.uuid4().hex[:12]
                try:
                    if not self.path(checkpoint_id).exists():
                        break
                except ValueError:
                    continue
        existing = self.path(checkpoint_id)
        target = existing
        record = dict(snapshot)
        record.pop('_cardbooru_reference', None)
        if isinstance(name, str) and kind in ('checkpoint', 'import'):
            title = existing.stem if _NAMED_REFERENCE.fullmatch(existing.name) else self.reference_title(checkpoint_id, name, kind)
            created = time.time()
            if existing.is_file() and not existing.is_symlink():
                try:
                    previous = self.read_record(checkpoint_id).get('_cardbooru_reference', {})
                except (OSError, ValueError, RecursionError):
                    previous = {}
                if not isinstance(previous, dict):
                    previous = {}
                created = self.creation_time(previous, existing.stat())
                # Earlier named files appended a date. Keep the ID and original name.
                if 'created' not in previous and _NAMED_REFERENCE.fullmatch(existing.name):
                    title = re.sub(r' - \d{4}-\d{2}-\d{2}$', '', title)
            target = self.directory / (title + '.json')
            record['_cardbooru_reference'] = {'name': title, 'kind': kind, 'source': name[:256], 'created': created}
        if existing.is_symlink() or target.is_symlink():
            raise ValueError('Cannot write a symbolic link.')
        data = json.dumps(record, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode('utf-8')
        if len(data) > MAX_CHECKPOINT_BYTES:
            raise ValueError('The maximum checkpoint size is 32 MB.')
        self.directory.mkdir(parents=True, exist_ok=True)
        # Atomic replacement prevents a failed overwrite from damaging the previous checkpoint.
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(dir=self.directory, suffix='.tmp', delete=False) as file:
                temporary = Path(file.name)
                file.write(data)
            # A legacy UUID-only file is renamed on overwrite; its ID and old snapshot remain valid
            # even if the subsequent atomic write fails.
            if existing != target and existing.is_file():
                existing.replace(target)
            temporary.replace(target)
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)
        return checkpoint_id

    @_locked
    def read_record(self, checkpoint_id):
        target = self.path(checkpoint_id)
        if target.is_symlink():
            raise ValueError('Cannot read a symbolic link.')
        with target.open('rb') as file:
            data = file.read(MAX_CHECKPOINT_BYTES + 1)
        if len(data) > MAX_CHECKPOINT_BYTES:
            raise ValueError('The maximum checkpoint size is 32 MB.')
        return self.validate(json.loads(data))

    def read(self, checkpoint_id):
        record = self.read_record(checkpoint_id)
        record.pop('_cardbooru_reference', None)
        return record

    def saved_references(self):
        """Scan only the current profile's saved workflows; external backups are unknowable."""
        used = {}
        complete = True

        def failed(_):
            nonlocal complete
            complete = False

        for directory, directories, filenames in os.walk(self.workflows_directory, onerror=failed):
            if any((Path(directory) / name).is_symlink() for name in directories):
                complete = False
            for filename in filenames:
                path = Path(directory) / filename
                if path.suffix.lower() != '.json':
                    continue
                if path.is_symlink():
                    complete = False
                    continue
                try:
                    with path.open('rb') as file:
                        data = file.read(MAX_CHECKPOINT_BYTES + 1)
                    if len(data) > MAX_CHECKPOINT_BYTES:
                        complete = False
                        continue
                    stack = [json.loads(data)]
                    found = set()
                    while stack:
                        item = stack.pop()
                        if isinstance(item, dict):
                            ref = item.get('cardbooru_workflow_reference')
                            if isinstance(ref, dict):
                                key = ref.get('checkpointId')
                                if isinstance(key, str) and re.fullmatch(REFERENCE_ID, key):
                                    record = used.setdefault(key, {'workflows': 0, 'name': ref.get('name'),
                                        'kind': 'checkpoint' if ref.get('checkpoint') is True else 'import'})
                                    if key not in found:
                                        record['workflows'] += 1
                                        found.add(key)
                            stack.extend(item.values())
                        elif isinstance(item, list):
                            stack.extend(item)
                except (OSError, ValueError, RecursionError):
                    complete = False
        # A missing workflows directory on a new profile is an empty collection.
        if not self.workflows_directory.exists():
            complete = True
        return used, complete

    def list(self):
        used, complete = self.saved_references()
        entries = []
        seen = set()
        for path in self.directory.glob('*.json'):
            checkpoint_id = self.file_id(path)
            if path.is_symlink() or not checkpoint_id or checkpoint_id in seen:
                continue
            seen.add(checkpoint_id)
            try:
                stat = path.stat()
            except OSError:
                continue
            usage = used.get(checkpoint_id, {})
            try:
                record = self.read_record(checkpoint_id)
                metadata = record.get('_cardbooru_reference')
                metadata = metadata if isinstance(metadata, dict) else {}
                valid = True
            except (OSError, ValueError, RecursionError):
                metadata, valid = {}, False
            name = path.stem if _NAMED_REFERENCE.fullmatch(path.name) else metadata.get('name') or usage.get('name')
            kind = metadata.get('kind') or usage.get('kind')
            entries.append({'id': checkpoint_id, 'name': name if isinstance(name, str) else 'Cached reference',
                'kind': kind if kind in ('checkpoint', 'import') else 'unknown', 'valid': valid,
                'size': stat.st_size, 'created': self.creation_time(metadata, stat), 'modified': stat.st_mtime, 'workflows': usage.get('workflows', 0)})
        return {'entries': sorted(entries, key=lambda ref: (-ref['modified'], ref['id'])), 'scanComplete': complete}

    @_locked
    def delete(self, checkpoint_id, expected_modified=None):
        target = self.path(checkpoint_id)
        if target.is_symlink():
            raise ValueError('Cannot delete a symbolic link.')
        if expected_modified is not None and target.stat().st_mtime != expected_modified:
            raise ValueError('This reference changed after the cache was listed. Reopen Manage cache.')
        target.unlink()
