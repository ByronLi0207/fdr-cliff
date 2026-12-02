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
    fig, ax = new_figure(
        f"Expected review lists fell from {before['report']:.1f} to "
        f"{after['report']:.1f} per 1,000 screens",
        f"Nonempty BH lists · {setup['m']} independent tests, "
        f"{setup['signals']} signals, {setup['q']:.0%} target",
        title_chars=48,
        subtitle_chars=79,
    )
    positions = [3.65, 3.05, 1.45, 0.85]
    counts = [case[key] for case in (before, after) for key in ("with_true", "all_false")]
    categories = ["With a true discovery", "Entirely false"] * 2
    ax.barh(positions, counts, height=0.28, color=[COLORS["main"], COLORS["second"]] * 2)
    ax.set(xlim=(0, 185), ylim=(0.5, 4.65))
    ax.set_xticks([0, 40, 80, 120, 160])
    ax.set_yticks(positions, categories)
    ax.tick_params(axis="y", colors=COLORS["ink"], labelsize=11)
    for position, count in zip(positions, counts):
        ax.annotate(f"{count:.1f}", (count, position), xytext=(6, 0),
                    textcoords="offset points", va="center", fontsize=12,
                    family=SANS, color=COLORS["ink"], fontweight="bold")
    for band, position, case in ((4, 4.25, before), (5, 2.05, after)):
        ax.text(0, position, f"Band {band}", va="center", fontsize=13,
                family=SANS, color=COLORS["ink"], fontweight="bold")
        ax.text(185, position, f"{case['report']:.1f} total", ha="right", va="center",
                fontsize=11, family=SANS, color=COLORS["dek"])

    # Keep the single source line readable in a narrow preview.
    fig._layout["u"] *= 1.25
    finish(fig, note="", source=SOURCE,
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
