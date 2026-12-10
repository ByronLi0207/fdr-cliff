"""Draw the README figure from the validated BH scenarios."""

import json
from pathlib import Path

from figure_style import COLORS, SANS, finish, new_figure, style_axes


ROOT = Path(__file__).resolve().parents[1]
SOURCE = "validation/key-results.json"
OUTPUT = ROOT / "docs" / "figures"


def reserve_axis_label_space(ax):
    position = ax.get_position()
    # Leave room for a horizontal axis title above the template's source note.
    ax.set_position(
        [position.x0, position.y0 + 0.05, position.width, position.height - 0.05]
    )


def draw_false_share(rows, setup):
    steps = [row["band"] for row in rows]
    values = [100 * row["summary"]["pfdr"] for row in rows]
    fdr = 100 * rows[0]["summary"]["fdr"]
    before, after = values[3:5]
    fig, ax = new_figure("", "", height_px=780)
    reserve_axis_label_space(ax)
    style_axes(ax, grid_axis="y")
    ax.set(xlim=(0.6, 12.4), ylim=(0, 109))
    ax.set_xticks([1, 2, 3, 4, 5, 6, 8, 10, 12])
    ax.set_yticks([0, 25, 50, 75, 100], ["0", "25", "50", "75", "100%"])
    ax.set_xlabel("Signal p-value band (between consecutive BH cutoffs)", color=COLORS["dek"],
                  family=SANS, labelpad=7)
    ax.axhline(fdr, color=COLORS["dek"], linewidth=1.15, linestyle=(0, (4, 3)))
    ax.step(steps, values, where="mid", color=COLORS["main"], linewidth=2.3, zorder=3)
    ax.scatter([4, 5], [before, after], s=30, color=COLORS["main"], edgecolors="white",
               linewidths=0.75, zorder=4)
    for band, value in ((4, before), (5, after)):
        ax.annotate(f"{value:.1f}%", (band, value), xytext=(-5, 7), textcoords="offset points",
                    color=COLORS["main"], family=SANS, fontsize=11.5, fontweight="bold",
                    ha="center", va="bottom")
    ax.annotate("Nonempty lists (pFDR)", (12, values[-1]), xytext=(0, -8),
                textcoords="offset points", ha="right", va="top", color=COLORS["main"],
                family=SANS, fontsize=10.5)
    ax.annotate(f"All screens (FDR), {fdr:.3f}%", (12, fdr), xytext=(0, 6),
                textcoords="offset points", ha="right", va="bottom", color=COLORS["dek"],
                family=SANS, fontsize=10.5)
    ax.set_ylabel("Average false share of discovery lists", color=COLORS["dek"], family=SANS, labelpad=8)
    finish(fig, note=None, source=None, credit=None, path=OUTPUT / "first-view.png")


def main():
    results = json.loads((ROOT / SOURCE).read_text(encoding="utf-8"))
    rows = sorted(
        (row for row in results["moving_band"] if 1 <= row["band"] <= 12),
        key=lambda row: row["band"],
    )
    OUTPUT.mkdir(parents=True, exist_ok=True)
    draw_false_share(rows, results["setup"])
    print("Rendered docs/figures/first-view.png.")


if __name__ == "__main__":
    main()
