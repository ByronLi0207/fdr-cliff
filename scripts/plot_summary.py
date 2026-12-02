"""Regenerate the README figure from the exact validation output."""

import json
from pathlib import Path
from typing import List
from xml.sax.saxutils import escape


ROOT = Path(__file__).resolve().parents[1]
RESULTS = ROOT / "validation" / "key-results.json"
FIGURE = ROOT / "validation" / "first-view.svg"


def main() -> None:
    rows = json.loads(RESULTS.read_text(encoding="utf-8"))["moving_band"]
    band = {
        row["band"]: row
        for row in rows
        if row["m"] == 24 and row["signals"] == 3 and row["q"] == 0.05
    }
    plotted_bands = sorted(index for index in band if index <= 12)
    before, after = 4, 5
    first = band[before]
    second = band[after]
    desc = (
        f"For {first['m']} independent tests and {first['signals']} true signals, "
        f"moving from band {before} to {after} changes pFDR from "
        f"{first['summary']['pfdr']:.1%} to {second['summary']['pfdr']:.1%}. "
        f"FDR stays at {first['summary']['fdr']:.3%}. The right panel shows expected "
        "review lists per 1,000 screens and whether they contain a true discovery."
    )
    svg: List[str] = [
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1140 488" role="img" aria-labelledby="title desc">',
        '<title id="title">One BH cutoff changes the review queue</title>',
        f'<desc id="desc">{escape(desc)}</desc>',
        '<rect width="1140" height="488" rx="18" fill="#f4eff7"/>',
        '<style>text{font-family:system-ui,sans-serif;fill:#281936}.muted{fill:#64586e}'
        '.title{font-family:Georgia,serif;font-weight:700}.violet{fill:#643199}</style>',
    ]

    def label(x: float, y: float, value: str, size: int, extra: str = "") -> None:
        svg.append(f'<text x="{x:g}" y="{y:g}" font-size="{size}" {extra}>{escape(value)}</text>')

    def line(x1: float, y1: float, x2: float, y2: float, color: str, extra: str = "") -> None:
        svg.append(f'<line x1="{x1:g}" y1="{y1:g}" x2="{x2:g}" y2="{y2:g}" stroke="{color}" {extra}/>')

    def rectangle(x: float, y: float, width: float, height: float, fill: str, radius: int = 0) -> None:
        svg.append(f'<rect x="{x:g}" y="{y:g}" width="{width:g}" height="{height:g}" rx="{radius}" fill="{fill}"/>')

    label(32, 46, "One BH cutoff changes the review queue", 31, 'class="title"')
    label(33, 72, f"{first['m']} independent tests · {first['signals']} true signals · BH target {first['q']:.0%}", 14, 'class="muted"')
    rectangle(26, 95, 652, 365, "#ffffff", 13)
    rectangle(697, 95, 417, 365, "#ffffff", 13)
    label(47, 132, "Average false share", 21, 'class="title"')
    label(716, 132, "Lists per 1,000 screens", 21, 'class="title"')
    label(716, 157, "Only screens with at least one discovery enter review.", 13, 'class="muted"')

    start_x, end_x, start_y, end_y = 105.0, 649.0, 173.0, 367.0

    def chart_x(index: int) -> float:
        return start_x + (index - plotted_bands[0]) * (end_x - start_x) / (plotted_bands[-1] - plotted_bands[0])

    def chart_y(fraction: float) -> float:
        return end_y - fraction * (end_y - start_y)

    for fraction in (0, 0.25, 0.5, 0.75, 1):
        y = chart_y(fraction)
        line(start_x, y, end_x, y, "#e5dce9")
        label(start_x - 11, y + 4, f"{fraction:.0%}", 12, 'class="muted" text-anchor="end"')
    for index in plotted_bands:
        label(chart_x(index), end_y + 22, str(index), 12, 'text-anchor="middle" class="muted"')
    label((start_x + end_x) / 2, 417, "Signal p-value band", 13, 'text-anchor="middle" class="muted"')

    base_y = chart_y(first["summary"]["fdr"])
    line(start_x, base_y, end_x, base_y, "#4f6a7e", 'stroke-dasharray="6 5" stroke-width="2"')
    points = [(chart_x(index), chart_y(band[index]["summary"]["pfdr"])) for index in plotted_bands]
    path = f"M {points[0][0]:g},{points[0][1]:g}"
    for (last_x, _), (x, y) in zip(points, points[1:]):
        path += f" H {(last_x + x) / 2:g} V {y:g} H {x:g}"
    svg.append(f'<path d="{path}" fill="none" stroke="#7737b4" stroke-width="3.5" stroke-linejoin="round"/>')
    for index in (before, after):
        value = band[index]["summary"]["pfdr"]
        x, y = chart_x(index), chart_y(value)
        svg.append(f'<circle cx="{x:g}" cy="{y:g}" r="5" fill="#7737b4" stroke="white" stroke-width="1.5"/>')
        label(x, y - 12, f"{value:.1%}", 14, 'class="violet" font-weight="700" text-anchor="middle"')
    line(345, 128, 365, 128, "#7737b4", 'stroke-width="3"')
    label(373, 132, "Nonempty (pFDR)", 12)
    line(518, 128, 538, 128, "#4f6a7e", 'stroke-dasharray="5 4" stroke-width="2"')
    label(546, 132, "All screens (FDR)", 12)
    label(48, 440, f"FDR across all bands is {first['summary']['fdr']:.3%}.", 13, 'class="muted"')

    scale = 350 / max(first["per_1000"]["report"], second["per_1000"]["report"])
    for row, y in ((first, 206), (second, 300)):
        counts = row["per_1000"]
        true_width = counts["with_true"] * scale
        false_width = counts["all_false"] * scale
        label(717, y, f"Band {row['band']}", 16, 'font-weight="700"')
        label(1092, y, f"{counts['report']:.1f} lists", 16, 'text-anchor="end" font-weight="700"')
        rectangle(717, y + 14, true_width, 16, "#643199")
        rectangle(717 + true_width, y + 14, false_width, 16, "#ba812b")
        label(717, y + 53, f"{counts['with_true']:.1f} with a true signal  ·  {counts['all_false']:.1f} entirely false", 14, 'class="muted"')
    line(717, 377, 1093, 377, "#e5dce9")
    label(717, 404, f"At band {after}, {second['summary']['falseOnlyGivenReport']:.1%} of lists are entirely false.", 14, 'font-weight="700"')
    label(717, 429, "That event and the average false share have the same denominator.", 12, 'class="muted"')
    svg.append('</svg>')
    FIGURE.write_text("\n".join(svg) + "\n", encoding="utf-8")
    print("Regenerated validation/first-view.svg from the exact moving-band results.")


if __name__ == "__main__":
    main()
