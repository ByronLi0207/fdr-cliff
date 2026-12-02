"""Render the validation sensitivity figure from the checked result rows."""

from html import escape
from pathlib import Path


INK = "#231a2d"
MUTED = "#5d5268"
GRID = "#e8e0ee"
PURPLE = "#6538a0"
ORANGE = "#a64026"
TEAL = "#1a6764"


def draw_sensitivity(results: dict, output: Path) -> None:
    width, height = 1080, 414
    top, base, plot_width = 132, 320, 420
    markup = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}" role="img" aria-labelledby="title summary">',
        '<title id="title">Sensitivity to signal spread and the BH target</title>',
        '<desc id="summary">The left chart plots pFDR for mixtures in two pairs of adjacent bands. The right chart varies the BH target with Gaussian effects fixed and plots report probability and pFDR.</desc>',
        '<rect width="100%" height="100%" rx="20" fill="#faf7fc"/>',
        '<style>text{font-family:system-ui,sans-serif} .axis{font-size:12px} .subtitle{font-weight:600} .legend{font-size:13px}</style>',
    ]

    def label(x, y, words, size=14, fill=INK, extra=""):
        markup.append(f'<text x="{x}" y="{y}" fill="{fill}" font-size="{size}" {extra}>{escape(words)}</text>')

    def line(x1, y1, x2, y2, color, stroke=1, dash=""):
        markup.append(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{color}" stroke-width="{stroke}" stroke-dasharray="{dash}"/>')

    def panel(left, title, x_ticks, x_caption, x_max):
        label(left - 45, 111, title, 18, extra='class="subtitle"')
        for level in range(0, 101, 25):
            y = base - (base - top) * level / 100
            line(left, y, left + plot_width, y, GRID)
            label(left - 10, y + 4, f"{level}%", 12, MUTED, 'class="axis" text-anchor="end"')
        for value in x_ticks:
            x = left + plot_width * value / x_max
            line(x, base, x, base + 4, MUTED)
            label(x, base + 20, f"{value:.0%}", 12, MUTED, 'class="axis" text-anchor="middle"')
        label(left + plot_width / 2, base + 43, x_caption, 13, MUTED, 'text-anchor="middle"')

    def series(left, records, x_key, y_key, x_max, color, dash=""):
        coords = []
        for row in records:
            x = left + plot_width * row[x_key] / x_max
            y = base - (base - top) * row["summary"][y_key]
            coords.append((x, y))
        points = " ".join(f"{x:.2f},{y:.2f}" for x, y in coords)
        markup.append(f'<polyline points="{points}" fill="none" stroke="{color}" stroke-width="3" stroke-dasharray="{dash}"/>')
        for x, y in coords:
            markup.append(f'<circle cx="{x:.2f}" cy="{y:.2f}" r="3.6" fill="white" stroke="{color}" stroke-width="2"/>')

    def legend(x, y, words, color, dash=""):
        line(x, y - 4, x + 22, y - 4, color, 3, dash)
        label(x + 29, y, words, 13, extra='class="legend"')

    label(30, 40, "The cliff depends on how the signals move", 28, extra='class="subtitle"')
    label(31, 65, "Finite-screen reference probabilities for independent tests", 15, MUTED)

    left_a, left_b = 78, 607
    panel(left_a, "Spread three signals across adjacent bands", [0, .25, .5, .75, 1], "Chance each signal enters the earlier band", 1)
    for band, color, dash in ((4, PURPLE, ""), (5, ORANGE, "6 4")):
        rows = [row for row in results["split_band"] if row["band"] == band]
        series(left_a, rows, "early_fraction", "pfdr", 1, color, dash)
    legend(left_a, 391, "Bands 4–5 pFDR", PURPLE)
    legend(left_a + 183, 391, "Bands 5–6 pFDR", ORANGE, "6 4")

    panel(left_b, "Fix the Gaussian effects and vary the target", [.00, .05, .10, .15, .20], "BH target", .2)
    series(left_b, results["fixed_gaussian"], "q", "reportProbability", .2, TEAL)
    series(left_b, results["fixed_gaussian"], "q", "pfdr", .2, PURPLE, "6 4")
    legend(left_b, 391, "Report probability", TEAL)
    legend(left_b + 183, 391, "pFDR", PURPLE, "6 4")
    markup.append("</svg>")
    output.write_text("\n".join(markup) + "\n", encoding="utf-8")
