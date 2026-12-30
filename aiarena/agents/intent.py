"""Bounded personal objectives, shared by games but never by seats.

Only the player can change its objectives. A promise references a published
utterance from the current observation, never free-form model output.
"""


def fields(offers):
    return {
        "goal": {"type": "string", "maxLength": 64},
        "concern": {"type": "string", "maxLength": 64},
        "promise": {"type": "integer", "minimum": 0, "maximum": len(offers)},
    }


GUIDE = (
    "goal记下想跨回合达成的目标，concern记下未解决的问题或改变主意的条件。"
    "promise填自己要跟进的原话编号。省略沿用，目标或问题填空串清除，原话填0解除跟进。"
)


def extract(args, offers, clean):
    """Remove private arguments before passing the command to the game."""
    patch = {}
    for key in ("goal", "concern"):
        if key in args:
            value = args.pop(key)
            text = clean(value, 64)
            if text or not value.strip():
                patch[key] = text or None
    if "promise" in args:
        index = args.pop("promise")
        patch["promise"] = list(offers[index - 1]) if index else None
    return patch


def update(previous, patch, observed):
    """Copy on write so earlier snapshots retain the original evidence."""
    current = dict(previous)
    for key, value in patch.items():
        if value is None:
            current.pop(key, None)
        else:
            current[key] = {"as_of": observed, "value": value}
    return current


def personal(current):
    return {
        label: {"截至": current[k]["as_of"], "内容": current[k]["value"]}
        for k, label in (("goal", "我的目标"), ("concern", "待解决"))
        if k in current
    }
