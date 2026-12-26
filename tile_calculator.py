"""CPU-only redraw grid estimator for Ultimate SD Upscale (FLS + LLLite)."""
import math


MODES = ('Performance', 'Balanced', 'Quality')


def round_up(value, quantum=8):
    return math.ceil(value / quantum) * quantum


def calculate_tiles(width, height, upscale_by, min_tile_size, max_tile_size,
                    divisible_by, square_tiles, optimization, tile_padding=32):
    """Return a deterministic grid and uniform-sampling cost estimate."""
    if not (1 <= width <= 16384 and 1 <= height <= 16384 and
            math.isfinite(upscale_by) and .05 <= upscale_by <= 4):
        raise ValueError('Source dimensions must be 1–16384 and upscale_by 0.05–4.')
    if not (64 <= min_tile_size <= max_tile_size <= 8192 and
            1 <= divisible_by <= 8192 and 0 <= tile_padding <= 8192):
        raise ValueError('Invalid tile size limits, divisor or padding.')
    if optimization not in MODES:
        raise ValueError('Unknown optimization mode.')

    # USDU accepts multiples of 8; also honor the user's stronger alignment.
    quantum = math.lcm(8, divisible_by)
    first = round_up(min_tile_size, quantum)
    last = max_tile_size // quantum * quantum
    if first > last:
        raise ValueError('No aligned tile size fits the minimum and maximum.')
    target_w, target_h = round_up(width * upscale_by), round_up(height * upscale_by)
    target_area = target_w * target_h

    def axis(target):
        # Anything larger than the first tile that covers this axis adds only
        # resizing/padding cost, never useful image context.
        end = min(last, max(first, round_up(target, quantum)))
        return [(size, math.ceil(target / size), (target - 1) % size + 1,
                 round_up(size + tile_padding))
                for size in range(first, end + 1, quantum)]

    if square_tiles:
        pairs = ((size, math.ceil(target_w / size), (target_w - 1) % size + 1, padded,
                  size, math.ceil(target_h / size), (target_h - 1) % size + 1, padded)
                 for size, _, _, padded in axis(max(target_w, target_h)))
    else:
        ys = axis(target_h)
        pairs = (a + b for a in axis(target_w) for b in ys)
    best = None
    for tw, cols, edge_w, pw, th, rows, edge_h, ph in pairs:
        count = cols * rows
        peak = pw * ph
        work = count * peak
        if optimization == 'Performance':
            score = (count, work, peak)
        elif optimization == 'Quality':
            # Favor more useful context with a modest tolerance for extra grid
            # coverage; penalize slivers and don't reward area outside the canvas.
            useful = min(tw, target_w) * min(th, target_h)
            coverage_penalty = max(0, count * tw * th / target_area - 1.15)
            edge_penalty = max(0, .5 - edge_w * edge_h / useful)
            score = (count, round(coverage_penalty + edge_penalty, 9), -useful, work, peak)
        else:
            # Approximate total pixels + per-tile overhead + peak sampling area.
            # Soft Anima-inspired preference, not a memory or quality guarantee.
            band_penalty = max(0, peak - 1_600_000) / 1_600_000
            if target_area >= 1_000_000:
                band_penalty += .15 * max(0, 1_000_000 - peak) / 1_000_000
            cost = work / target_area + .12 * count + .55 * peak / 1_600_000 + band_penalty
            score = (round(cost, 9), count, work, peak)
        # Stable tie-break, favor a shape matching the actual canvas.
        key = score + (abs(tw * target_h - th * target_w), tw, th)
        if best is None or key < best[0]:
            best = (key, (tw, th, cols, rows, pw, ph))
    tw, th, cols, rows, pw, ph = best[1]
    return {
        'source': [width, height], 'target': [target_w, target_h],
        'tile': [tw, th], 'grid': [cols, rows], 'padded': [pw, ph],
        'tile_count': cols * rows,
    }


class CardbooruTileCalculator:
    CATEGORY = 'Cardbooru/Tools'
    DESCRIPTION = 'Calculate an efficient redraw tile grid for Ultimate SD Upscale, without resizing images.'
    FUNCTION = 'calculate'
    RETURN_TYPES = ('FLOAT', 'INT', 'INT')
    RETURN_NAMES = ('upscale_by', 'tile_width', 'tile_height')

    @classmethod
    def INPUT_TYPES(cls):
        return {'required': {
            'upscale_by': ('FLOAT', {'default': 2.0, 'min': .05, 'max': 4.0, 'step': .05,
                'tooltip': 'Connect the upscale_by output to Ultimate SD Upscale for synchronized scaling.'}),
            'width': ('INT', {'default': 1024, 'min': 0, 'max': 16384, 'advanced': True,
                'tooltip': 'Optional source width when no image is connected. Leave at 0 if unused.'}),
            'height': ('INT', {'default': 1024, 'min': 0, 'max': 16384, 'advanced': True,
                'tooltip': 'Optional source height when no image is connected. Leave at 0 if unused.'}),
            'min_tile_size': ('INT', {'default': 768, 'min': 64, 'max': 8192, 'step': 8}),
            'max_tile_size': ('INT', {'default': 1536, 'min': 64, 'max': 8192, 'step': 8}),
            'divisible_by': ('INT', {'default': 8, 'min': 8, 'max': 8192, 'step': 8}),
            'square_tiles': ('BOOLEAN', {'default': True}),
            'optimization': (list(MODES), {'default': 'Balanced'}),
            'tile_padding': ('INT', {'default': 32, 'min': 0, 'max': 8192, 'step': 8,
                'tooltip': 'Match Ultimate SD Upscale tile_padding. Used to estimate uniform sampling dimensions.'}),
        }, 'optional': {'image': ('IMAGE',)}}

    def calculate(self, width, height, upscale_by, min_tile_size, max_tile_size,
                  divisible_by, square_tiles, optimization, tile_padding=32, image=None):
        if image is not None:
            height, width = int(image.shape[1]), int(image.shape[2])
        elif not width or not height:
            raise ValueError('Connect an IMAGE or set both manual source dimensions.')
        summary = calculate_tiles(width, height, upscale_by, min_tile_size, max_tile_size,
                                  divisible_by, square_tiles, optimization, tile_padding)
        return {'ui': {'tile_calculation': [summary]},
                'result': (float(upscale_by), *summary['tile'])}
