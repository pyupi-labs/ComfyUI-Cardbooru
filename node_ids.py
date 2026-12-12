"""Canonical node IDs and compatibility for workflows written before the rename."""

LEGACY_NODE_IDS = {
    'CardbooruConcatenate3': 'CardbooruConcatenateX3',
    'CardbooruConcatenate4': 'CardbooruConcatenateX4',
    'CardbooruConcatenateAnima': 'CardbooruConcatenateClean',
    'CardbooruConcatenateSpaces': 'CardbooruConcatenateCleanAdvanced',
    'CardbooruPrompts': 'CardbooruPositiveNegative',
}


def canonical_node_id(name):
    return LEGACY_NODE_IDS.get(name, name) if isinstance(name, str) else name


def register_legacy_nodes(classes, display_names):
    """Retain old API IDs without offering duplicate nodes in the normal menu."""
    for old, current in LEGACY_NODE_IDS.items():
        cls = classes[current]
        classes[old] = type(old, (cls,), {
            'DEPRECATED': True,
            '__module__': cls.__module__,
        })
        display_names[old] = display_names[current]
