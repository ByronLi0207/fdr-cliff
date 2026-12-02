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
        f"The mean false share rose from {before:.1f}% to {after:.1f}% between bands 4 and 5",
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
    finish(fig, note="FDR assigns a false share of zero to empty lists.", source=SOURCE,
           credit=CREDIT, path=OUTPUT / "first-view.png")


def draw_review_cover(rows, setup):
    before, after = rows[3:5]
    false_only_share = after["summary"]["falseOnlyGivenReport"]
    fig, ax = new_figure(
        f"Nearly {false_only_share:.0%} of band {after['band']} lists are entirely false",
        f"Expected lists per 1,000 BH screens · {setup['m']} tests, "
        f"{setup['signals']} signals, {setup['q']:.0%} target",
        height_px=930,
        dpi=250,
        title_chars=52,
        subtitle_chars=79,
    )
    positions = [1.10, 0.69]
    ax.set(xlim=(0, 185), ylim=(0.39, 1.43))
    ax.set_xticks([])
    ax.set_yticks(positions, [f"Band {row['band']}" for row in (before, after)])
    style_axes(ax, grid_axis=None)
    ax.tick_params(axis="y", colors=COLORS["ink"], labelsize=13)
    for position, row in zip(positions, (before, after)):
        case = row["per_1000"]
        ax.barh(position, case["with_true"], height=0.21, color=COLORS["main"])
        if case["all_false"]:
            ax.barh(position, case["all_false"], left=case["with_true"], height=0.21, color=COLORS["second"])
            blue_center = case["with_true"] / 2
            olive_center = case["with_true"] + case["all_false"] / 2
            ax.text(blue_center, position, f"{case['with_true']:.1f}", ha="center", va="center",
                    fontsize=11, family=SANS, color="white", fontweight="bold")
            ax.text(olive_center, position, f"{case['all_false']:.1f}", ha="center", va="center",
                    fontsize=11, family=SANS, color=COLORS["ink"], fontweight="bold")
            ax.text(olive_center, position - 0.14, "Entirely false", ha="center", va="top",
                    fontsize=11, family=SANS, color=COLORS["ink"])
        ax.text(case["report"] + 4, position, f"{case['report']:.1f}", va="center",
                fontsize=14, family=SANS, color=COLORS["ink"], fontweight="bold")

    ax.text(1, positions[0] + 0.14, "With a true discovery", va="bottom",
            fontsize=11, family=SANS, color=COLORS["ink"])
    fig._layout["u"] = 1.08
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
