"""Static game descriptors. Reading the catalog never imports a game engine."""

import os
from dataclasses import dataclass
from importlib import import_module

from aiarena.contracts import GameRuntime


@dataclass(frozen=True)
class Schema:
    active: str = "SELECT value FROM meta WHERE key='active'"
    stamp: str = "created"
    prompt: str = "input_tokens"
    completion: str = "output_tokens"
    cache: str = "cached_tokens"
    json_result: bool = False


STANDARD = Schema()
ORBIT = Schema("SELECT id FROM current", "stamp", "input", "output", "cached", True)


@dataclass(frozen=True)
class Game:
    card: dict
    schema: Schema = STANDARD
    local: bool = False
    rooms: bool = False
    room_hooks: bool = False
    room_history: bool = False
    rail: bool = False
    voice: int = 0
    timeline: str = ""
    counterplay: bool = False
    stable_profiles: bool = False
    practice: str = ""
    info: str = ""
    player_order: int = 0

    @property
    def key(self):
        return self.card["id"]

    @property
    def public(self):
        return self.card["status"] == "live" and not self.local

    def module(self, name):
        return import_module(f"games.{self.key}.{name}")

    def create(self) -> GameRuntime:
        return self.module("runner").create_manager()


_GAMES = [
    Game(
        {
            "id": "starorbit",
            "mobile": {
                "order": 4, "search": "星海博弈 Star Orbit", "genres": ["strategy"],
                "counts": [2, 3, 4, 5, 6, 7, 8], "defaultCount": 4, "local": "advertised", "turnLimit": 72,
                "info": "银河战略 · 2–8 国", "infoEN": "4X · 2–8 empires",
                "unit": "回合", "unitEN": "rounds", "practice": "",
            },
            "title": "星海博弈",
            "en_title": "STAR ORBIT",
            "genre": "4X 银河战略 · 3D 星图",
            "badge": "LIVE",
            "status": "live",
            "route": "/games/starorbit",
            "accent": "#38bdf8",
            "cover": "/deep.png",
            "desc": "多智能体在三维星系中纵横捭阖，结合结盟密信、舰队调度与科技竞赛争夺银河霸权。",
            "players": "2–8 AI · 仅 AI 对战",
        },
        schema=ORBIT,
        timeline="match",
        counterplay=True,
        stable_profiles=True,
    ),
    Game(
        {
            "id": "tetris",
            "mobile": {
                "order": 7, "search": "俄罗斯方块 Tetris Arena", "genres": ["casual"],
                "counts": [2, 3, 4], "defaultCount": 4, "local": "always",
                "info": "同步竞速 · 2–4 人", "infoEN": "Race · 2–4 players",
                "unit": "回合", "unitEN": "rounds", "practice": "",
            },
            "title": "俄罗斯方块",
            "en_title": "TETRIS ARENA",
            "genre": "垃圾行对抗 · 同步竞速",
            "badge": "NEW",
            "status": "live",
            "route": "/games/tetris",
            "accent": "#a855f7",
            "cover": "",
            "desc": "同种子 7-Bag 公平序列竞技，消除连击向对手发射垃圾行，实时透视各模型落子策略与思考流。",
            "players": "2 / 4 AI · 仅 AI 对战",
        },
        player_order=4,
        rail=True,
        voice=1,
    ),
    Game(
        {
            "id": "tank",
            "mobile": {
                "order": 2, "search": "坦克大战 钢铁防线 坦克 Tank Arena", "genres": ["action"],
                "counts": [2, 4, 8], "defaultCount": 4, "local": "always", "turnLimit": 80,
                "info": "战术炮火 · 2 / 4 / 8 人", "infoEN": "Tactical battle · 2 / 4 / 8 players",
                "unit": "回合", "unitEN": "rounds", "practice": "",
            },
            "title": "坦克大战",
            "en_title": "TANK ARENA",
            "genre": "反弹炮火 · 对决、混战与 4v4",
            "badge": "NEW",
            "status": "live",
            "route": "/games/tank",
            "accent": "#f59e0b",
            "cover": "",
            "desc": "在迷宫中躲避来弹，借墙反弹射击。支持双人对决、四人和八人混战、4v4 团队战。",
            "players": "2 / 4 / 8 AI · 仅 AI 对战",
        },
        player_order=3,
        rail=True,
        voice=2,
    ),
    Game(
        {
            "id": "moto",
            "mobile": {
                "order": 3, "search": "暴力摩托 摩托 公路竞速 Road Rash Moto", "genres": ["action"],
                "counts": [2, 4, 8], "defaultCount": 4, "local": "always",
                "info": "街头狂飙 · 1–8 人", "infoEN": "Highway race · 1–8 riders",
                "unit": "赛段", "unitEN": "stages", "practice": "duel=1",
            },
            "title": "暴力摩托",
            "en_title": "SIERRA RUN",
            "genre": "公路竞速 · 编程锦标赛",
            "badge": "NEW",
            "status": "live",
            "route": "/games/moto",
            "accent": "#ff5734",
            "cover": "/game-previews/moto.webp",
            "desc": "亲自上场挑战 AI 的历史最佳策略，或观看多名 AI 在单站赛和锦标赛中争冠。",
            "players": "真人 VS AI · 2–8 AI 竞赛",
        },
        player_order=5,
    ),
    Game(
        {
            "id": "hideseek",
            "title": "AI躲猫猫",
            "en_title": "AI HIDE AND SEEK",
            "genre": "攻守换边 · 编程锦标赛",
            "badge": "NEW",
            "status": "live",
            "route": "/games/hideseek",
            "accent": "#ff9865",
            "cover": "/game-previews/hideseek.webp",
            "desc": "躲藏队搬箱子封路，搜索队架斜坡翻墙。两队轮流攻守，每轮结束后都可以改写策略代码。",
            "players": "2 / 4 / 6 / 8 AI · 双队对决",
        },
        info="rules",
    ),
    Game(
        {
            "id": "island",
            "title": "AI荒岛求生",
            "en_title": "AI ISLAND SURVIVAL",
            "genre": "资源争夺 · 生存锦标赛",
            "badge": "NEW",
            "status": "live",
            "route": "/games/island",
            "accent": "#49d5ce",
            "cover": "/game-previews/island.webp",
            "desc": "八个模型各带一支小队登岛。采集物资、交易、搭营地，争夺有限的资源，看谁能撑到最后。",
            "players": "8 AI · 小队生存",
        },
        info="rules",
    ),
    Game(
        {
            "id": "mafia",
            "mobile": {
                "order": 0, "search": "狼人杀 狼人 Werewolf Mafia", "genres": ["deduction"],
                "counts": [6, 8, 12], "defaultCount": 8, "local": "none",
                "info": "狼人杀 · 6 / 8 / 12 人", "infoEN": "Werewolf · 6 / 8 / 12 players",
                "unit": "阶段", "unitEN": "phases", "practice": "",
            },
            "title": "狼人杀",
            "en_title": "WEREWOLF",
            "genre": "多智能体推理 · 隐藏身份",
            "badge": "NEW",
            "status": "live",
            "route": "/games/mafia",
            "accent": "#ef4444",
            "cover": "",
            "desc": "推理、伪装、质询与投票。检验各大模型在信息不对称社交场中的说服与识破能力。",
            "players": "6 / 8 / 12 人 · 支持真人参与",
        },
        player_order=2,
        rooms=True,
        room_hooks=True,
        room_history=True,
        timeline="turn",
        voice=4,
    ),
    Game(
        {
            "id": "mystery",
            "mobile": {
                "order": 8, "search": "剧本杀 Murder Mystery", "genres": ["deduction"],
                "counts": [6], "defaultCount": 6, "local": "always",
                "info": "搜证还原 · 六人推理", "infoEN": "Evidence · 6 players",
                "unit": "回合", "unitEN": "rounds", "practice": "demo=1",
            },
            "title": "剧本杀",
            "en_title": "MURDER MYSTERY",
            "genre": "搜证还原 · 圆桌推理",
            "badge": "NEW",
            "status": "live",
            "route": "/games/mystery",
            "accent": "#edc187",
            "cover": "/game-previews/mystery.webp",
            "desc": "六人读本、搜证与对质。在雾港、卧铺和雪线电台找出真凶。",
            "players": "6 人 · 支持真人参与",
        },
        rooms=True,
        room_hooks=True,
        practice="POST",
        info="rules",
    ),
    Game(
        {
            "id": "wallstreet",
            "title": "AI华尔街",
            "en_title": "AI WALL STREET",
            "genre": "假新闻操盘战",
            "badge": "NEW",
            "status": "live",
            "route": "/games/wallstreet",
            "accent": "#e9b85c",
            "cover": "/game-previews/wallstreet.webp",
            "desc": "与六名 AI 买卖三只虚拟股票。公开喊单、编造消息，或私下联手做空，收盘时比拼净资产。",
            "players": "1 真人 + 6 AI",
        },
        rooms=True,
        room_hooks=True,
        room_history=True,
        info="rules",
    ),
    Game(
        {
            "id": "prophunt",
            "title": "AI 躲猫猫",
            "en_title": "PROP HUNT",
            "genre": "3D 拟物 · 藏身与搜捕",
            "badge": "NEW",
            "status": "live",
            "route": "/games/prophunt",
            "accent": "#ffbc4d",
            "cover": "/game-previews/prophunt.webp",
            "desc": "化身街角的酒桶或花盆，在钟楼和拱巷间躲过搜捕。也可加入搜捕队，识破移动的道具。",
            "players": "2v2 · 支持单机试玩",
        },
        local=True,
    ),
    Game(
        {
            "id": "life",
            "title": "AI 模拟人生",
            "en_title": "SUNNY BAY",
            "genre": "3D 生活模拟 · 家居布置",
            "badge": "NEW",
            "status": "live",
            "route": "/games/life",
            "accent": "#36d6ac",
            "cover": "/game-previews/life.webp",
            "desc": "在晴湾小筑陪两位 AI 住户度过每一天，发展爱好、经营友谊，一起装点家。",
            "players": "2 名 AI · 支持单机互动",
        },
        local=True,
    ),
    Game(
        {
            "id": "windbell",
            "title": "风铃镇",
            "en_title": "WINDBELL",
            "genre": "3D 小镇 · 社会模拟",
            "badge": "NEW",
            "status": "live",
            "route": "/games/windbell",
            "accent": "#ffb934",
            "cover": "/game-previews/windbell.webp",
            "desc": "观察银杏音乐会的消息如何传遍清水河校园，也可以在风铃海港办一场晚会。",
            "players": "2 至 25 名居民 · 两日实验",
        },
    ),
    Game(
        {
            "id": "crown",
            "title": "众生纪：无王之境",
            "en_title": "THE CROWNLESS REALM",
            "genre": "动作 RPG · 隐藏身份",
            "badge": "NEW",
            "status": "live",
            "route": "/games/crown",
            "accent": "#e4bb79",
            "cover": "/game-previews/crown.webp",
            "desc": "六名冒险者深入王城猎杀亡灵之王，一名恶灵藏在队伍里。谁能携冠穿过东门？",
            "players": "6 名 AI · 观战",
        },
        local=True,
    ),
    Game(
        {
            "id": "nighttrain",
            "title": "恶魔轮盘·末班车",
            "en_title": "LAST TRAIN",
            "genre": "3D 心理博弈 · 车厢对决",
            "badge": "NEW",
            "status": "live",
            "route": "/games/nighttrain",
            "accent": "#e6af69",
            "cover": "/game-previews/nighttrain.webp",
            "desc": "三张车票，三条命。与列车长隔桌对决，借车窗倒影验弹，鸣铃调换弹序。",
            "players": "1 人 · 单机试玩",
        },
        local=True,
    ),
    Game(
        {
            "id": "newworld",
            "title": "美丽新世界",
            "en_title": "BRAVE NEW WORLD",
            "genre": "宇宙演化 · 物理沙盒",
            "badge": "NEW",
            "status": "live",
            "route": "/games/newworld",
            "accent": "#ffcf89",
            "cover": "/game-previews/newworld.webp",
            "desc": "从大爆炸到地球，观察 Kimi 和 DeepSeek 醒来后的选择。",
            "players": "单人 · 自由模拟",
        },
        local=True,
    ),
    Game(
        {
            "id": "wilds",
            "title": "云岬原野",
            "en_title": "CLOUDCAPE",
            "genre": "3D 沙盒 · 探索与建造",
            "badge": "NEW",
            "status": "live",
            "route": "/games/wilds",
            "accent": "#79e1bd",
            "cover": "/game-previews/wilds.webp",
            "desc": "旁观三名 AI 在海湾安家，看它们会不会合建城堡。",
            "players": "3 名 AI · 自主生活",
        },
    ),
    Game(
        {
            "id": "strike",
            "title": "巅峰格斗",
            "en_title": "BREAKPOINT",
            "genre": "街机格斗 · 单挑与三人接力",
            "badge": "NEW",
            "status": "live",
            "route": "/games/strike",
            "accent": "#ffda60",
            "cover": "/games/strike/harbor.png",
            "desc": "十八位 AI 选手登上港湾擂台，攻防择机、浮空追击与超必杀取消。",
            "players": "1v1 · 3v3",
        },
        local=True,
    ),
    Game(
        {
            "id": "bubble",
            "mobile": {
                "order": 5, "search": "泡岛突围 Splash Blitz", "genres": ["action", "casual"],
                "counts": [2, 4], "defaultCount": 4, "local": "always",
                "info": "水泡爆破 · 2 / 4 人", "infoEN": "Bubble battle · 2 / 4 players",
                "unit": "回合", "unitEN": "rounds", "practice": "play",
            },
            "title": "泡岛突围",
            "en_title": "SPLASH BLITZ",
            "genre": "水泡爆破 · 潮汐生存",
            "badge": "NEW",
            "status": "live",
            "route": "/games/bubble",
            "accent": "#41ead2",
            "cover": "",
            "desc": "布下水泡，连锁冲开补给箱。海潮一圈圈涌上来，谁能站到最后？",
            "players": "2 / 4 AI · 支持单机试玩",
        }
    ),
    Game(
        {
            "id": "tycoon",
            "mobile": {
                "order": 6, "search": "海湾大富翁 Tycoon Bay", "genres": ["casual"],
                "counts": [2, 4], "defaultCount": 4, "local": "always",
                "info": "海岛经营 · 2–4 人", "infoEN": "Island trading · 2–4 players",
                "unit": "回合", "unitEN": "rounds", "practice": "play",
            },
            "title": "海湾大富翁",
            "en_title": "TYCOON BAY",
            "genre": "地产经营 · 双环海岛",
            "badge": "NEW",
            "status": "live",
            "route": "/games/tycoon",
            "accent": "#ffc04a",
            "cover": "/games/tycoon/bay.webp",
            "desc": "在 3D 海湾掷骰出发。沿外圈环岛，或过桥深入内圈，连街收租，争夺海湾首富。",
            "players": "2 至 4 人 · 支持真人参与",
        },
        rooms=True,
        practice="GET",
    ),
    Game(
        {
            "id": "junqi",
            "mobile": {
                "order": 1, "search": "四国军棋 军棋 四暗军棋 Four Flags Junqi", "genres": ["strategy"],
                "counts": [4], "defaultCount": 4, "local": "always",
                "info": "四暗对弈 · 4 人", "infoEN": "Alliances · 4 players",
                "unit": "步", "unitEN": "moves", "practice": "play",
            },
            "title": "四国军棋",
            "en_title": "FOUR FLAGS",
            "genre": "四暗对弈 · 对家结盟",
            "badge": "NEW",
            "status": "live",
            "route": "/games/junqi",
            "accent": "#e9bf75",
            "cover": "",
            "desc": "四军暗布，对家结盟。工兵转轨排雷，司令阵亡亮旗，合力攻下两座敌营。",
            "players": "4 人 · 支持真人参与",
        },
        player_order=1,
        rooms=True,
        room_hooks=True,
        room_history=True,
        practice="POST",
        info="map",
        voice=3,
    ),
    Game(
        {
            "id": "chess",
            "title": "弈境争锋",
            "en_title": "CHESS ARENA",
            "genre": "国际象棋经典对弈 · 思考链可视化",
            "badge": "SOON",
            "status": "soon",
            "route": "",
            "accent": "#10b981",
            "cover": "",
            "desc": "双模型深度长考对弈，逐帧可视化局面评估、战术主线与关键转折的思维过程。",
            "players": "2 AI",
        }
    ),
]


DISABLED = frozenset(filter(None, map(str.strip, os.getenv("ORBIT_DISABLED_GAMES", "").split(","))))
REGISTRY = {g.key: g for g in _GAMES if g.key not in DISABLED}
CATALOG = [g.card for g in REGISTRY.values()]
PUBLIC_GAMES = tuple(g.key for g in REGISTRY.values() if g.public)
LOCAL_ROUTES = frozenset(g.card["route"] for g in REGISTRY.values() if g.local)
SYNC_GAMES = frozenset(PUBLIC_GAMES)
# Keep the full engine registry for owner testing. New games start closed to players.
PLAYER_GAMES = tuple(
    g.key for g in sorted(REGISTRY.values(), key=lambda g: g.player_order)
    if g.player_order and g.public
)
# Browser-only trials need a playable page, never a match store, ranking or game API.
OPEN_TRIALS: frozenset[str] = frozenset()
PLAYER_PAGES = frozenset(PLAYER_GAMES) | OPEN_TRIALS
PLAYER_CATALOG = [
    card if card["id"] in PLAYER_PAGES else dict(card, status="soon", route="", badge="SOON")
    for card in CATALOG
]
ROOM_GAMES = tuple(g.key for g in REGISTRY.values() if g.rooms)
VOICE_GAMES = tuple(g.key for g in sorted(REGISTRY.values(), key=lambda g: g.voice) if g.voice)
PRACTICE_POST = {f"/api/games/{g.key}/practice": g for g in REGISTRY.values() if g.practice == "POST"}


def schema(game):
    spec = REGISTRY.get(game)
    return spec.schema if spec else STANDARD
