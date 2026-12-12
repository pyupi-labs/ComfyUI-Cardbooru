"""Select the last available IMAGE without copying its tensor."""

import re


def image_input(name):
    return isinstance(name, str) and re.fullmatch(r'image_[1-9][0-9]*', name) is not None


class ImageInputs(dict):
    """Describe arbitrary numbered sockets to ComfyUI's input validator."""

    def __contains__(self, name):
        return image_input(name)

    def __getitem__(self, name):
        if not image_input(name):
            raise KeyError(name)
        return ('IMAGE', {'lazy': True})


def ordered_images(inputs):
    return sorted((name for name in inputs if image_input(name)),
                  key=lambda name: int(name[6:]), reverse=True)


def valid_image(value):
    # Inspect dimensions only: no truth-value test, GPU readback or tensor copy.
    shape = getattr(value, 'shape', ())
    return len(shape) == 4 and all(size > 0 for size in shape)


class CardbooruImageSelector:
    CATEGORY = 'Cardbooru/Tools'
    DESCRIPTION = 'Send the last available image or all connected stages to a save node.'
    FUNCTION = 'select'
    RETURN_TYPES = ('IMAGE',)
    RETURN_NAMES = ('image',)
    # A ComfyUI execution list supports different resolutions without cat/resize.
    OUTPUT_IS_LIST = (True,)

    @classmethod
    def INPUT_TYPES(cls):
        # All sockets are optional: Mute may remove even image_1 from the prompt.
        return {'required': {'save_all': ('BOOLEAN', {'default': False,
                    'tooltip': 'Send all available stages, or only the last one.'})},
                'optional': ImageInputs({'image_1': ('IMAGE', {'lazy': True})}),
                'hidden': {'dynprompt': 'DYNPROMPT', 'unique_id': 'UNIQUE_ID',
                           'execution_list': 'EXECUTION_LIST'}}

    def check_lazy_status(self, save_all=False, dynprompt=None, unique_id=None, execution_list=None, **images):
        needed = []
        for name in ordered_images(images):
            value = images[name]
            if valid_image(value):
                if not save_all:
                    return []
                continue
            if value is not None:
                continue
            # None means either unresolved or a resolved empty output. Consult
            # the execution cache to distinguish them, including cached None
            # from previous queue runs. Never store execution state on the node.
            if dynprompt is not None and execution_list is not None:
                link = dynprompt.get_node(unique_id)['inputs'].get(name)
                if isinstance(link, list) and len(link) == 2:
                    cached = execution_list.get_cache(link[0], unique_id)
                    if cached is not None and cached.outputs is not None and link[1] < len(cached.outputs):
                        continue
            if not save_all:
                return [name]
            needed.append(name)
        return needed

    def select(self, save_all=False, dynprompt=None, unique_id=None, execution_list=None, **images):
        selected = []
        seen = set()
        names = ordered_images(images)
        if save_all:
            names.reverse()
        for name in names:
            if valid_image(images[name]):
                value = images[name]
                # Bypass can route the exact same batch into several sockets.
                if id(value) not in seen:
                    selected.append(value)
                    seen.add(id(value))
                if not save_all:
                    break
        if selected:
            return (selected,)
        raise ValueError('Image Selector: no image is available. Connect an active IMAGE output.')
