// KimMCP_Stop: stop play mode the way the Game > Stop menu item does.
// enfusion-mcp's wb_stop calls SwitchToEditMode, which reports success while play keeps running.
// The server side checks KimMCP_State afterwards, because the switch lands a frame or more later.

class KimMCP_StopRequest : JsonApiStruct
{
	string method;  // "menu" (default) or "api"

	void KimMCP_StopRequest()
	{
		RegV("method");
	}
}

class KimMCP_StopResponse : JsonApiStruct
{
	string status;
	string message;

	void KimMCP_StopResponse()
	{
		RegV("status");
		RegV("message");
	}
}

class KimMCP_Stop : NetApiHandler
{
	override JsonApiStruct GetRequest()
	{
		return new KimMCP_StopRequest();
	}

	override JsonApiStruct GetResponse(JsonApiStruct request)
	{
		KimMCP_StopRequest req = KimMCP_StopRequest.Cast(request);
		KimMCP_StopResponse resp = new KimMCP_StopResponse();

		WorldEditor we = Workbench.GetModule(WorldEditor);
		if (!we)
		{
			resp.status = "error";
			resp.message = "WorldEditor module not available";
			return resp;
		}

		if (req.method == "api")
		{
			we.SwitchToEditMode();
			resp.status = "ok";
			resp.message = "SwitchToEditMode called";
			return resp;
		}

		array<string> menuPath = {"Game", "Stop"};
		we.ExecuteAction(menuPath);
		resp.status = "ok";
		resp.message = "Game > Stop executed";
		return resp;
	}
}
