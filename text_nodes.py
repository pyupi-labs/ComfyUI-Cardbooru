"""Standalone prompt string utilities; no image or library access."""
import re
from .node_ids import canonical_node_id


def split_prompt_fields(text):
    """Split top-level commas while preserving nested and escaped syntax."""
    parts, current, stack = [], [], []
    escaped = False
    pairs = {')': '(', ']': '[', '}': '{'}
    for char in text:
        if escaped:
            current.append(char)
            escaped = False
            continue
        if char == '\\':
            current.append(char)
            escaped = True
            continue
        if char in '([{':
            stack.append(char)
        elif char in pairs and stack and stack[-1] == pairs[char]:
            stack.pop()
        if char == ',' and not stack:
            parts.append(''.join(current))
            current = []
        else:
            current.append(char)
    parts.append(''.join(current))
    return parts


def clean_prompt_commas(text):
    return ', '.join(part.strip() for part in split_prompt_fields(text) if part.strip())


_COUNT_TAG = re.compile(r'(1)(girl|boy|other)|([2-9]|[1-9][0-9]{1,8})(girl|boy|other)s', re.IGNORECASE)


def merge_count_tags(fields, with_indices=False):
    singles = {}
    plurals = {}
    removed = set()
    for index, field in enumerate(fields):
        match = _COUNT_TAG.fullmatch(field.strip())
        if not match:
            continue
        kind = (match[2] or match[4]).lower()
        if match[1]:
            singles.setdefault(kind, []).append(index)
        else:
            seen = plurals.setdefault(kind, set())
            if match[3] in seen:
                removed.add(index)
            seen.add(match[3])
    for kind, indices in singles.items():
        if kind in plurals:
            removed.update(indices)
        elif len(indices) > 1:
            first = indices[0]
            fields[first] = fields[first].replace(fields[first].strip(), f'{len(indices)}{kind}s', 1)
            removed.update(indices[1:])
    return [(field, index) if with_indices else field
            for index, field in enumerate(fields) if index not in removed]


def preview_segments(chunks, delimiter, preserve_score_tags=True, clean_commas=True, merge_character_counts=True):
    """Apply the same cleanup while retaining ownership of the surviving text."""
    text, owners = '', []
    for index, chunk in enumerate(chunks):
        if index:
            text += delimiter
            owners.extend([None] * len(delimiter))
        text += chunk['text']
        owners.extend([index] * len(chunk['text']))
    # Underscore normalization replaces one character with one character.
    text = re.sub(r'(?<!\w)score_[1-9](?!\w)|_',
                  lambda match: ' ' if match.group() == '_' else match.group(), text, flags=re.IGNORECASE) if preserve_score_tags else text.replace('_', ' ')
    fields = split_prompt_fields(text)
    field_owners, cursor = [], 0
    for field in fields:
        field_owners.append(owners[cursor:cursor + len(field)])
        cursor += len(field) + 1
    indexed = merge_count_tags(fields, with_indices=True) if merge_character_counts else list(zip(fields, range(len(fields))))
    output, output_owners = '', []
    emitted = 0
    for field, index in indexed:
        source = field_owners[index]
        if len(field) != len(source):
            # A merged count belongs to the block containing its first count.
            owner = next((item for item in source if item is not None), None)
            source = [owner] * len(field)
        if clean_commas:
            if not field.strip():
                continue
            start = len(field) - len(field.lstrip())
            end = len(field.rstrip())
            field, source = field[start:end], source[start:end]
        if emitted:
            separator = ', ' if clean_commas else ','
            separator_owner = output_owners[-1] if output_owners and source and output_owners[-1] == source[0] else None
            output += separator
            output_owners.extend([separator_owner] * len(separator))
        output += field
        output_owners.extend(source)
        emitted += 1
    segments = []
    for char, owner in zip(output, output_owners):
        if segments and segments[-1]['owner'] == owner:
            segments[-1]['text'].append(char)
        else:
            segments.append({'text': [char], 'owner': owner})
    return [{**({key: value for key, value in chunks[item['owner']].items() if key != 'text'}
                if item['owner'] is not None else {'label': '', 'source_text': ''}),
             'text': ''.join(item['text'])} for item in segments]


def execution_blocks(strings, delimiter, result, prompt=None, unique_id=None, **options):
    """Split nested sources only when their reconstructed text matches execution."""
    graph = prompt if isinstance(prompt, dict) else {}

    def source_polarity(value):
        if not isinstance(value, list) or len(value) != 2:
            return {}
        key, slot = value
        kind = canonical_node_id(graph.get(str(key), {}).get('class_type'))
        if (kind == 'CardbooruPositiveNegative' and slot == 1
                or kind == 'CardbooruLoadImagePrompts' and slot == 3):
            return {'source_polarity': 'negative'}
        if (kind in ('CardbooruPositive', 'CardbooruPositiveNegative') and slot == 0
                or kind == 'CardbooruLoadImagePrompts' and slot == 2):
            return {'source_polarity': 'positive'}
        return {}

    def resolve(value, seen):
        if isinstance(value, str):
            return [{'text': value, 'source_text': value, 'label': ''}]
        if not isinstance(value, list) or len(value) != 2 or len(seen) >= 32:
            return None
        key, slot = str(value[0]), value[1]
        if key in seen or key not in graph:
            return None
        node = graph[key]
        inputs = node.get('inputs', {})
        title = node.get('_meta', {}).get('title', node.get('class_type', 'String'))
        kind = canonical_node_id(node.get('class_type'))
        concatenate = {'CardbooruConcatenateX3': 'abc', 'CardbooruConcatenateX4': 'abcd'}
        if kind in concatenate and slot == 0 and isinstance(inputs.get('delimiter', ''), str):
            chunks = []
            for letter in concatenate[kind]:
                child = resolve(inputs.get(f'string_{letter}', ''), seen | {key})
                if child is None:
                    return None
                if chunks:
                    chunks.append({'text': inputs.get('delimiter', ''), 'source_text': '', 'label': ''})
                chunks.extend(child)
            return chunks
        if kind in ('CardbooruPositive', 'CardbooruPositiveNegative'):
            field = 'positive_prompt' if slot == 0 else 'negative_prompt'
            enabled = 'use_edited_prompt' if slot == 0 else 'use_edited_negative'
            candidate = inputs.get(field) if inputs.get(enabled) and not inputs.get('use_copyright') else None
        else:
            candidates = [inputs[name] for name in ('text', 'string', 'value') if isinstance(inputs.get(name), str)]
            candidate = candidates[0] if slot == 0 and len(candidates) == 1 else None
        if not isinstance(candidate, str):
            return None
        return [{'text': candidate, 'source_text': candidate, 'label': title, **source_polarity(value)}]

    inputs = graph.get(str(unique_id), {}).get('inputs', {})
    chunks = []
    for index, text in enumerate(strings):
        if index:
            chunks.append({'text': delimiter, 'source_text': '', 'label': ''})
        field = f'string_{chr(97 + index)}'
        value = inputs.get(field)
        parts = resolve(value, set())
        if parts is None or ''.join(part['text'] for part in parts) != text:
            parts = [{'text': text, 'source_text': text, 'label': field, **source_polarity(value)}]
        chunks.extend(parts)
    chunks = [{**chunk, 'source_id': index} for index, chunk in enumerate(chunks)]
    segments = preview_segments(chunks, '', **options)
    # Never let annotation change or approximate the executed prompt.
    return segments if ''.join(part['text'] for part in segments) == result else []


class CardbooruConcatenateCleanAdvanced:
    CATEGORY = 'Cardbooru/Concatenate'
    FUNCTION = 'execute'
    RETURN_TYPES = ('STRING',)
    RETURN_NAMES = ('text',)
    DESCRIPTION = 'Join two prompts with configurable cleanup.'

    @classmethod
    def INPUT_TYPES(cls):
        return {'required': {
            'string_a': ('STRING', {'default': '', 'multiline': True}),
            'string_b': ('STRING', {'default': '', 'multiline': True}),
            'delimiter': ('STRING', {'default': ',', 'tooltip': 'Inserted between the two strings. Comma cleanup is applied afterward when enabled.'}),
            'preserve_score_tags': ('BOOLEAN', {'default': True, 'tooltip': 'Keep score_1 through score_9 unchanged, as recommended for Anima. Turn off to replace every underscore.'}),
        }, 'optional': {
            'clean_commas': ('BOOLEAN', {'default': True, 'tooltip': 'Remove empty top-level comma fields and trim tag boundaries.'}),
            'merge_character_counts': ('BOOLEAN', {'default': True, 'tooltip': 'Combine repeated singular character counts. Explicit plural counts take priority and identical plural tags appear once.'}),
        }, 'hidden': {'prompt': 'PROMPT', 'unique_id': 'UNIQUE_ID'}}

    def concatenate(self, string_a='', string_b='', delimiter='', preserve_score_tags=True, clean_commas=True,
                    merge_character_counts=True):
        text = string_a + delimiter + string_b
        if preserve_score_tags:
            text = re.sub(r'(?<!\w)score_[1-9](?!\w)|_',
                          lambda match: ' ' if match.group() == '_' else match.group(),
                          text, flags=re.IGNORECASE)
        else:
            text = text.replace('_', ' ')
        if merge_character_counts:
            fields = merge_count_tags(split_prompt_fields(text))
            text = ', '.join(field.strip() for field in fields if field.strip()) if clean_commas else ','.join(fields)
        elif clean_commas:
            text = clean_prompt_commas(text)
        return (text,)

    def execute(self, string_a='', string_b='', delimiter='', preserve_score_tags=True, clean_commas=True,
                merge_character_counts=True, prompt=None, unique_id=None):
        result = self.concatenate(string_a, string_b, delimiter, preserve_score_tags, clean_commas, merge_character_counts)
        blocks = execution_blocks((string_a, string_b), delimiter, result[0], prompt, unique_id,
                                  preserve_score_tags=preserve_score_tags, clean_commas=clean_commas,
                                  merge_character_counts=merge_character_counts)
        return {'ui': {'text': [result[0]], 'blocks': [blocks]}, 'result': result}


class CardbooruConcatenateClean(CardbooruConcatenateCleanAdvanced):
    DESCRIPTION = 'Join and clean up two prompts.'

    def execute(self, string_a='', string_b='', delimiter='', prompt=None, unique_id=None):
        result = self.concatenate(string_a, string_b, delimiter)
        blocks = execution_blocks((string_a, string_b), delimiter, result[0], prompt, unique_id)
        return {'ui': {'text': [result[0]], 'blocks': [blocks]}, 'result': result}

    @classmethod
    def INPUT_TYPES(cls):
        inputs = super().INPUT_TYPES()
        del inputs['required']['preserve_score_tags']
        del inputs['optional']
        return inputs

    def concatenate(self, string_a='', string_b='', delimiter=''):
        return super().concatenate(string_a, string_b, delimiter,
                                   preserve_score_tags=True, clean_commas=True)


class CardbooruConcatenateAnima3Advanced(CardbooruConcatenateCleanAdvanced):
    DEPRECATED = True
    DESCRIPTION = 'Join three prompt strings in A, B, C order with configurable Anima cleanup.'

    @classmethod
    def INPUT_TYPES(cls):
        inputs = super().INPUT_TYPES()
        required = inputs['required']
        del inputs['optional']['merge_character_counts']
        inputs['required'] = {key: value for key, value in list(required.items())[:2]}
        inputs['required']['string_c'] = ('STRING', {'default': '', 'multiline': True})
        inputs['required'].update(list(required.items())[2:])
        return inputs

    def concatenate(self, string_a='', string_b='', string_c='', delimiter='',
                    preserve_score_tags=True, clean_commas=True):
        joined = delimiter.join((string_a, string_b, string_c))
        return super().concatenate(joined, '', '', preserve_score_tags, clean_commas, merge_character_counts=False)

    def execute(self, string_a='', string_b='', string_c='', delimiter='',
                preserve_score_tags=True, clean_commas=True):
        result = self.concatenate(string_a, string_b, string_c, delimiter, preserve_score_tags, clean_commas)
        return {'ui': {'text': [result[0]]}, 'result': result}


class CardbooruConcatenateAnima3(CardbooruConcatenateAnima3Advanced):
    FUNCTION = 'concatenate'
    DESCRIPTION = 'Join three prompt strings in A, B, C order. Anima cleanup is always enabled.'

    @classmethod
    def INPUT_TYPES(cls):
        inputs = super().INPUT_TYPES()
        del inputs['required']['preserve_score_tags']
        del inputs['optional']
        return inputs

    def concatenate(self, string_a='', string_b='', string_c='', delimiter=''):
        return super().concatenate(string_a, string_b, string_c, delimiter, True, True)


class CardbooruConcatenateX3:
    CATEGORY = 'Cardbooru/Concatenate'
    FUNCTION = 'concatenate'
    RETURN_TYPES = ('STRING',)
    RETURN_NAMES = ('text',)
    DESCRIPTION = 'Join three strings in order without cleanup.'

    @classmethod
    def INPUT_TYPES(cls):
        return {'required': {
            **{f'string_{key}': ('STRING', {'default': '', 'multiline': True}) for key in 'abc'},
            'delimiter': ('STRING', {'default': ','}),
        }}

    def concatenate(self, string_a='', string_b='', string_c='', delimiter=''):
        return (delimiter.join((string_a, string_b, string_c)),)


class CardbooruConcatenateX4(CardbooruConcatenateX3):
    DESCRIPTION = 'Join four strings in order without cleanup.'

    @classmethod
    def INPUT_TYPES(cls):
        inputs = super().INPUT_TYPES()
        delimiter = inputs['required'].pop('delimiter')
        inputs['required']['string_d'] = ('STRING', {'default': '', 'multiline': True})
        inputs['required']['delimiter'] = delimiter
        return inputs

    def concatenate(self, string_a='', string_b='', string_c='', string_d='', delimiter=''):
        return (delimiter.join((string_a, string_b, string_c, string_d)),)


# Legacy Python import names; new registrations use the canonical class names.
CardbooruConcatenate3 = CardbooruConcatenateX3
CardbooruConcatenate4 = CardbooruConcatenateX4
CardbooruConcatenateAnima = CardbooruConcatenateClean
CardbooruConcatenateSpaces = CardbooruConcatenateCleanAdvanced
