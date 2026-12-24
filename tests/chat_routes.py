"""Every chat-scoped route with a valid body, for the ownership tests."""

CHAT_ROUTES = [
    ("GET", "/api/chats/{c}", None),
    ("PATCH", "/api/chats/{c}", {"title": "mine now"}),
    ("DELETE", "/api/chats/{c}", None),
    ("PUT", "/api/chats/{c}/story", {"bible": "stolen", "lore": []}),
    ("PUT", "/api/chats/{c}/behavior", {"system_prompt": "stolen"}),
    ("PUT", "/api/chats/{c}/model", {"model": "stolen"}),
    ("POST", "/api/chats/{c}/summarize", None),
    ("PUT", "/api/chats/{c}/summary", {"summary": "stolen", "summary_upto": 0}),
    ("GET", "/api/chats/{c}/context", None),
    ("GET", "/api/chats/{c}/images/{i}", None),
    ("GET", "/api/chats/{c}/visuals", None),
    ("PUT", "/api/chats/{c}/visuals", {"style": "stolen"}),
    ("PUT", "/api/chats/{c}/visuals/cast/{name}", {"appearance": "stolen"}),
    ("POST", "/api/chats/{c}/images/{i}/retry", None),
    ("POST", "/api/chats/{c}/images/{i}/generate", {"price": None}),
    ("POST", "/api/chats/{c}/scene", {"seq": 1}),
    ("DELETE", "/api/chats/{c}/images/{i}/proposal", None),
    ("POST", "/api/chats/{c}/messages", {"content": "stolen question"}),
    ("GET", "/api/chats/{c}/messages/stream", None),
    ("POST", "/api/chats/{c}/messages/cancel", None),
]
