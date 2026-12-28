"""Choose effort for the actual decision, keeping explicit provider choices intact."""

from aiarena.models import connections


def family(model):
    return model.split("|", 1)[1].rsplit(":", 1)[-1].split("/")[-1].lower()


def live(model, phase):
    """Send an explicit effort on a route whose default consumed entire turns."""
    opts = choose(model, phase)
    if opts["mode"] == "auto" and family(model).startswith("minimax-m3.1-flash"):
        # Auto omits reasoning_effort for this family. Keep the configured
        # effort and ceiling, including on the second tool round.
        return dict(opts, mode="on")
    return opts


def play(model, phase):
    """Game-specific default for a remote move. Never mutate shared profiles."""
    platform, name = model.split("|", 1)
    base = connections.settings(platform, name)
    if connections.is_lan(platform) or base["mode"] != "auto":
        return base
    work_flash = model.startswith("flyingrtx|workbuddy_") and family(model).startswith(
        "minimax-m3.1-flash"
    )
    opts = dict(base, mode="on") if work_flash else base
    if phase == "repair" or base.get("effort") != "low" or base["budget"] != 4096:
        return opts
    if connections.reasoning_level(platform, name, opts) == "auto":
        return opts
    effort = "high" if phase in ("race", "study") else "medium"
    opts = dict(opts, effort=effort, budget=16384)
    # Some routes only expose low/high. A requested medium would resolve to low.
    if (
        effort == "medium"
        and connections.reasoning_level(platform, name, opts) == "low"
    ):
        upper = dict(opts, effort="high")
        if connections.reasoning_level(platform, name, upper) == "high":
            return upper
    return opts


def choose(model, phase):
    platform, name = model.split("|", 1)
    base = connections.settings(platform, name)
    if base["mode"] != "auto" or connections.is_lan(platform):
        return base
    kind = family(model)
    if not kind.startswith(
        ("gpt-6", "gemini-3", "deepseek-v4", "hy4.1", "seed-2", "kimi-k3")
    ):
        return base
    work = model.startswith("flyingrtx|workbuddy_")
    expensive = work and kind.startswith(("hy4.1", "deepseek-v4"))
    base_effort = base.get("effort", "low")
    # Explicit higher levels and custom ceilings are owned by the user.
    if "effort" not in base or base_effort != "low":
        return base
    deep = phase in ("race", "study")
    # WorkBuddy HY consumed the full 16k window even after asking to
    # simulate. In auto mode spend the extra search on sampled worlds;
    # a manually enabled reasoning profile still takes precedence above.
    if work and kind.startswith("hy4.1"):
        deep = False
    if phase == "deployment":
        deep = kind.startswith("deepseek-v4")
    quick = expensive and not deep
    mode = "off" if quick else "on" if kind.startswith("seed-2") else "auto"
    budget = base["budget"]
    if budget == 4096 and deep:
        budget = 16384 if expensive or kind.startswith("deepseek-v4") else 8192
    return dict(base, mode=mode, effort="medium" if deep else "low", budget=budget)
