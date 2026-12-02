"""Draw the README figure and portfolio cover from the validated BH scenarios."""

import json
from pathlib import Path

from figure_style import COLORS, SANS, finish, new_figure, style_axes


ROOT = Path(__file__).resolve().parents[1]
SOURCE = "validation/key-results.json"
OUTPUT = ROOT / "docs" / "figures"
CREDIT = "ByronLi0207/false-discovery-cliff"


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
    fig, ax = new_figure(
        f"Moving signals one band raised the mean false share from {before:.1f}% to {after:.1f}%",
        f"Average false share of BH discovery lists, % · {setup['m']} independent tests, "
        f"{setup['signals']} true signals, {setup['q']:.0%} target",
        height_px=980,
        title_chars=50,
        subtitle_chars=79,
    )
    reserve_axis_label_space(ax)
    style_axes(ax, grid_axis="y")
    ax.set(xlim=(0.6, 12.4), ylim=(0, 109))
    ax.set_xticks([1, 2, 3, 4, 5, 6, 8, 10, 12])
    ax.set_yticks([0, 25, 50, 75, 100], ["0", "25", "50", "75", "100%"])
    ax.set_xlabel("Signal p-value band", color=COLORS["dek"], family=SANS, labelpad=7)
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
    finish(fig, note="FDR assigns a false share of zero to empty lists.", source=SOURCE,
           credit=CREDIT, path=OUTPUT / "first-view.png")


def draw_review_cover(rows, setup):
    before, after = [row["per_1000"] for row in rows[3:5]]
    positions = [1.0, 0.0]
    true = [row["with_true"] for row in (before, after)]
    false = [row["all_false"] for row in (before, after)]
    fig, ax = new_figure(
        f"Expected review lists fell from {before['report']:.1f} to "
        f"{after['report']:.1f} per 1,000 screens",
        f"Expected nonempty BH lists by discovery type · {setup['m']} independent tests, "
        f"{setup['signals']} true signals, {setup['q']:.0%} target",
        title_chars=48,
        subtitle_chars=79,
    )
    reserve_axis_label_space(ax)
    ax.barh(positions, true, height=0.33, color=COLORS["main"])
    ax.barh(positions, false, left=true, height=0.33, color=COLORS["second"])
    ax.set(xlim=(0, 190), ylim=(-0.65, 1.52))
    ax.set_xticks([0, 40, 80, 120, 160])
    ax.set_yticks(positions, ["Band 4", "Band 5"])
    ax.tick_params(axis="y", colors=COLORS["ink"], labelsize=11)
    ax.set_xlabel("Expected lists per 1,000 screens", color=COLORS["dek"], family=SANS, labelpad=7)
    for position, numbers in zip(positions, (before, after)):
        ax.annotate(f"{numbers['report']:.1f} total", (numbers["report"], position),
                    xytext=(7, 0), textcoords="offset points", va="center",
                    fontsize=11, family=SANS, color=COLORS["ink"], fontweight="bold")

    ax.text(3, positions[0], "All contain a true discovery", va="center",
            fontsize=10.5, family=SANS, color="white")
    for text, anchor, label in (
        (f"{true[1]:.1f} with a true discovery", (true[1] / 2, -0.17), (2, -0.41)),
        (f"{false[1]:.1f} entirely false", (true[1] + false[1] / 2, 0.17), (true[1] + 1, 0.39)),
    ):
        ax.annotate(text, anchor, xytext=label, ha="left", va="center",
                    color=COLORS["ink"], family=SANS, fontsize=10.5,
                    arrowprops={"arrowstyle": "-", "color": COLORS["dek"], "lw": 0.7,
                                "shrinkA": 4, "shrinkB": 2})
    finish(fig, note="Only screens with at least one discovery enter review.", source=SOURCE,
           credit=CREDIT, path=OUTPUT / "cover.png")


def main():
    results = json.loads((ROOT / SOURCE).read_text(encoding="utf-8"))
    rows = sorted(
        (row for row in results["moving_band"] if 1 <= row["band"] <= 12),
        key=lambda row: row["band"],
    )
    OUTPUT.mkdir(parents=True, exist_ok=True)
    draw_false_share(rows, results["setup"])
    draw_review_cover(rows, results["setup"])
    print("Rendered docs/figures/first-view.png and docs/figures/cover.png.")


if __name__ == "__main__":
    main()
