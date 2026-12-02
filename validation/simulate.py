"""Generate labeled synthetic screens and apply BH directly to each draw."""

from dataclasses import dataclass
from math import erfc, sqrt
from random import Random
from typing import Callable, Sequence, Tuple


@dataclass
class Moments:
    total: float = 0.0
    squares: float = 0.0

    def add(self, value: float) -> None:
        self.total += value
        self.squares += value * value

    def estimate(self, n: int) -> Tuple[float, float]:
        mean = self.total / n
        variance = max(0.0, self.squares - n * mean**2) / (n - 1)
        return mean, sqrt(variance / n)


def uniform_band_draws(
    rng: Random, m: int, q: float, signals: int, band: int, early_fraction: float = 1.0
) -> list:
    width = q / m
    nulls = [1 - rng.random() for _ in range(m - signals)]
    signal_values = []
    for _ in range(signals):
        index = band if rng.random() < early_fraction else band + 1
        signal_values.append((index - rng.random()) * width)
    return nulls + signal_values


def gaussian_draws(rng: Random, effects: Sequence[float]) -> list:
    return [erfc(rng.gauss(effect, 1) / sqrt(2)) / 2 for effect in effects]


def simulate(
    draw_screen: Callable[[Random], list], q: float, nulls: int, repetitions: int, seed: int
) -> dict:
    rng = Random(seed)
    unconditional = {name: Moments() for name in ("reportProbability", "trueDiscoveryProbability", "falseOnlyProbability", "fdr")}
    conditional = {name: Moments() for name in ("falseOnlyGivenReport", "pfdr")}
    reports = 0
    for _ in range(repetitions):
        ordered = sorted((value, i) for i, value in enumerate(draw_screen(rng)))
        width = q / len(ordered)
        rank = 0
        for j, (value, _) in enumerate(ordered, 1):
            if value <= width * j:
                rank = j
        false = sum(i < nulls for _, i in ordered[:rank])
        fdp = false / rank if rank else 0
        false_only = rank == false and rank > 0
        unconditional["reportProbability"].add(rank > 0)
        unconditional["trueDiscoveryProbability"].add(rank > false)
        unconditional["falseOnlyProbability"].add(false_only)
        unconditional["fdr"].add(fdp)
        if rank:
            reports += 1
            conditional["falseOnlyGivenReport"].add(false_only)
            conditional["pfdr"].add(fdp)

    rows = []
    for moments, n in ((unconditional, repetitions), (conditional, reports)):
        for metric, tally in moments.items():
            estimate, mcse = tally.estimate(n)
            rows.append({"metric": metric, "estimate": estimate, "mcse": mcse, "effective_repetitions": n})
    return {"seed": seed, "repetitions": repetitions, "reports": reports, "estimates": rows}
