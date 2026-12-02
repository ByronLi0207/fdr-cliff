"""Draw the adjacent-band illustration from the checked validation rows."""

import json
from pathlib import Path

from figure_style import COLORS, SANS, finish, new_figure, style_axes


ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path("validation/key-results.json")
OUTPUT = Path("paper/figures/split-sensitivity.png")


def main():
    results = json.loads((ROOT / SOURCE).read_text(encoding="utf-8"))
    contrast = results["spread_contrast"]
    settings = results["setup"]
    early = contrast["early_fraction"]
    fig, ax = new_figure(
        title=(
            "Equal band chances narrow the pFDR gap "
            f"from {100 * contrast['homogeneous_gap']:.2f} to "
            f"{100 * contrast['adjacent_gap']:.2f} percentage points."
        ),
        subtitle=(
            f"Average false share among nonempty lists, for {settings['m']} independent tests, "
            f"{settings['signals']} true signals and a {settings['q']:.0%} BH target."
        ),
        height_px=1080,
        title_chars=51,
        subtitle_chars=68,
    )
    u = fig._layout["u"]
    bounds = ax.get_position()
    ax.set_position([bounds.x0, 0.23, bounds.width, bounds.y1 - 0.23])
    style_axes(ax, u, grid_axis="y")
    ax.set_xlim(-0.025, 1.23)
    ax.set_ylim(0, 1.03)
    ax.set_xticks([0, 0.25, 0.50, 0.75, 1], ["0%", "25%", "50%", "75%", "100%"])
    ax.set_yticks([0, 0.25, 0.50, 0.75, 1], ["0%", "25%", "50%", "75%", "100%"])
    ax.set_xlabel(
        "Chance each signal enters the earlier band",
        family=SANS, fontsize=11 * u, color=COLORS["ink"], labelpad=9 * u,
    )
    ax.axvline(early, color=COLORS["neutral"], lw=0.75 * u, linestyle=":")
    ax.spines["bottom"].set_visible(True)
    ax.spines["bottom"].set_color(COLORS["grid"])

    for band, color, linestyle in (
        (4, COLORS["main"], "-"),
        (5, COLORS["second"], "--"),
    ):
        rows = sorted(
            (row for row in results["split_band"] if row["band"] == band),
            key=lambda row: row["early_fraction"],
        )
        fractions = [row["early_fraction"] for row in rows]
        pfdr = [row["summary"]["pfdr"] for row in rows]
        curve = results["split_curves"][str(band)]
        ax.plot(
            [row["early_fraction"] for row in curve],
            [row["summary"]["pfdr"] for row in curve],
            color=color, linestyle=linestyle, lw=1.45 * u,
        )
        ax.plot(fractions, pfdr, color=color, linestyle="None", marker="o", markersize=4.3 * u)
        ax.text(
            1.028, pfdr[-1], f"Bands {band}\N{EN DASH}{band + 1}",
            family=SANS, fontsize=10.5 * u, fontweight="semibold",
            color=COLORS["ink"], va="center",
        )
        value = pfdr[fractions.index(early)]
        ax.annotate(
            f"{value:.2%}", (early, value), xytext=(-8 * u, 15 * u),
            textcoords="offset points", ha="right", family=SANS,
            fontsize=10.5 * u, color=COLORS["ink"],
        )

    (ROOT / OUTPUT).parent.mkdir(parents=True, exist_ok=True)
    finish(
        fig,
        note="Curves use the adjacent-band mixture. Markers show tabulated probabilities.",
        source=SOURCE.as_posix(),
        credit="ByronLi0207/false-discovery-cliff",
        path=ROOT / OUTPUT,
    )


if __name__ == "__main__":
    main()
