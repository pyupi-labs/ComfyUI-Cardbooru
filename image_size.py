"""Editable image dimensions for generation workflows."""


class CardbooruImageSize:
    CATEGORY = 'Cardbooru/Tools'
    DESCRIPTION = 'Set dimensions manually, choose a preset, or read a connected image when the workflow runs.'
    FUNCTION = 'dimensions'
    RETURN_TYPES = ('INT', 'INT')
    RETURN_NAMES = ('width', 'height')

    @classmethod
    def INPUT_TYPES(cls):
        return {'required': {
            'width': ('INT', {'default': 768, 'min': 1, 'max': 16384}),
            'height': ('INT', {'default': 1024, 'min': 1, 'max': 16384}),
        }, 'optional': {
            'image': ('IMAGE',),
            'use_image_size': ('BOOLEAN', {'default': True,
                'tooltip': 'Use the connected image dimensions on execution. Disable to use width and height.'}),
        }}

    def dimensions(self, width, height, image=None, use_image_size=True):
        if image is not None and use_image_size:
            height, width = int(image.shape[1]), int(image.shape[2])
            return {'ui': {'image_size': [width, height]}, 'result': (width, height)}
        return width, height
