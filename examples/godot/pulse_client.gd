## PULSE client for Godot 4 (GDScript). Talks to the PULSE server over local HTTP.
##
## 1. Start the server next to your game:   node bin/pulse-server.mjs --port 7777 --seed my-game
## 2. Add this script as an autoload named "Pulse" (Project > Project Settings > Autoload).
## 3. Call it from anywhere with await:
##
##     var r = await Pulse.request("registerNpc", [{"id": "ava", "name": "Ava", "presetId": "social_butterfly"}])
##     var reply = await Pulse.request("interact", ["ava", "hangout", {"now": game_hours, "activity": "coffee"}])
##     if reply.ok: $DialogueLabel.text = reply.result.text
##
## Every method of the JavaScript SDK is available by name with the same arguments (see API.md).
## Responses are dictionaries: {"ok": true, "result": ...} or {"ok": false, "error": "..."}.
## Note: JSON numbers arrive in Godot as floats.
extends Node

@export var url: String = "http://127.0.0.1:7777/rpc"
var _next_id: int = 0

func request(method: String, args: Array = []) -> Dictionary:
	_next_id += 1
	var http := HTTPRequest.new()
	add_child(http)
	var body := JSON.stringify({"id": _next_id, "method": method, "args": args})
	var err := http.request(url, ["Content-Type: application/json"], HTTPClient.METHOD_POST, body)
	if err != OK:
		http.queue_free()
		return {"ok": false, "error": "could not reach PULSE server (error %d)" % err}
	var res: Array = await http.request_completed
	http.queue_free()
	if res[0] != HTTPRequest.RESULT_SUCCESS:
		return {"ok": false, "error": "PULSE server request failed (result %d)" % res[0]}
	var parsed = JSON.parse_string(res[3].get_string_from_utf8())
	if typeof(parsed) != TYPE_DICTIONARY:
		return {"ok": false, "error": "unexpected response from PULSE server"}
	return parsed

## Convenience: collect and clear the game events PULSE produced (plan_agreed, favour_granted, npc_initiated...).
func drain_events() -> Array:
	var r: Dictionary = await request("drainEvents")
	if r.get("ok", false) and r.get("result") is Array:
		return r["result"]
	return []
