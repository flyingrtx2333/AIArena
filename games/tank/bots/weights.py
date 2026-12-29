"""Local search preferences. Physical constants live in physics.py."""

from dataclasses import dataclass


@dataclass(frozen=True)
class SolverWeights:
    exposure: float = 1.4  # Turns of direct fire within which to cross the firing line.
    approach: float = 0.35  # Bias maze routes toward the nearest opponent.
    lateral: float = 1.7  # Reward motion perpendicular to a close gun.
    standoff: float = 0.825  # Desired gap as a fraction of base shell travel.
    progress: float = 0.55  # Reward actual displacement after sliding.
    must_dodge: float = 0.55  # Holding next turn is fatal but an exit remains.
    stalled_distance: float = 0.2  # Minimum useful displacement.
    idle: int = 1  # Cost of deliberate stillness.
    blocked: int = 2  # Wasted drive against a wall or another hull.
    reversal_distance: float = 0.35  # Ignore tiny corrections when detecting reversals.
    reversal_radius: float = 0.38  # Returning this close to the prior start repeats a route.
    reversal: float = 1.4  # Discourage oscillation between adjacent positions.
    route_margin: float = 1.15  # At range discard routes far below the best.
    exit_spacing: float = 0.26  # Separate truly distinct endpoints and escape lanes.
    fine_spacing: float = 0.07  # Retain small corrections near a wall tip.
    lead_speed: float = 0.15  # Ignore jitter when extrapolating a moving target.
    bank_ticks: int = 16  # Prefer direct hits over comparable bank shots.
    shot: float = 0.65  # Base benefit of firing.
    flight: float = 0.12  # Lost accuracy per turn in flight.
    bank: float = 0.10  # Additional bounce uncertainty.
    cut: float = 0.12  # Reward each exit actually covered.
    max_cuts: int = 3  # Saturation of exit coverage.
    speculative_cap: float = 1.8  # Maximum density-scaled blind shot cost.
    speculative_base: float = 0.65  # Minimum blind shot cost before scaling.
    speculative_flight: float = 0.4  # Added exposure per turn until impact.
    race: int = 8  # Immediate wins outweigh route quality.
    counter: int = 3  # Adjust for the strongest counterplans.
    trade: float = 1.2  # Cost of a simultaneous kill.
    movement: float = 0.4  # Contribution of the route score to the combined action.
    route_loss_cap: int = 3  # Limit the disadvantage of a lifesaving retreat.
    duel_trap: int = 3  # Base cost of leaving no exit in a duel.
    duel_risk: int = 7  # Scale duel risk by the trapped fraction.
    melee_trap: float = 0.5  # Base cost of being trapped in a melee.
    melee_risk: int = 3  # Scale melee risk by the trapped fraction.
    strong_risk: int = 6  # Weight worlds with the most dangerous rival shots.
    missing_exit: float = 0.24  # Cost of losing one independent escape route.
    late_return: float = 0.9  # Penalize a future rebound, discounted by delay.
    shortlist_margin: float = 0.92  # Only competitive alternatives may be sampled.
    equivalent_route: float = 0.32  # Maximum loss for an interchangeable approach.
    extra_exit_margin: int = 1  # Allow a detour to open another escape route.
    rival_density: int = 2  # Additional hulls act like extra shells in a melee.
    density_floor: float = 0.125  # Below this density speculative shots are cheap.
    density_scale: int = 6  # Increase blind shot cost as the arena fills.
    density_cap: float = 1.5  # Cap density pressure so useful fire remains viable.
    edge_probe: float = 0.6  # Fraction of the visible hull angle to probe behind cover.
    race_trade: float = 0.15  # Trades count as a small loss in the initial race.
    rush_cap: float = 1.5  # Bound the contribution of rare point-blank rushes.
    rush_root: int = 4  # Keep even an uncommon rush relevant.
    rush_rate: int = 5  # Additional penalty proportional to point-blank frequency.
    shared_exit: float = 2.5  # A contested corner leaves one more turn to turn away.
    single_exit: float = 0.3  # A sole escape is more fragile than independent ones.


WEIGHTS = SolverWeights()
