// KimMCP_Editor: editor actions that otherwise need foreground clicks.
// action = openWorldEditor | openWorld | play | menu
// Each call returns at once; the server polls KimMCP_State to see the result land.

class KimMCP_EditorRequest : JsonApiStruct
{
	string action;
	string path;      // openWorld: world .ent path. menu: "Menu>Item>Sub"
	string module;    // menu: "world" (default) or "script"
	bool debugMode;

	void KimMCP_EditorRequest()
	{
		RegV("action");
		RegV("path");
		RegV("module");
		RegV("debugMode");
	}
}

class KimMCP_EditorResponse : JsonApiStruct
{
	string status;
	string message;
	bool result;

	void KimMCP_EditorResponse()
	{
		RegV("status");
		RegV("message");
		RegV("result");
	}
}

class KimMCP_Editor : NetApiHandler
{
	override JsonApiStruct GetRequest()
	{
		return new KimMCP_EditorRequest();
	}

	override JsonApiStruct GetResponse(JsonApiStruct request)
	{
		KimMCP_EditorRequest req = KimMCP_EditorRequest.Cast(request);
		KimMCP_EditorResponse resp = new KimMCP_EditorResponse();
		resp.status = "ok";

		if (req.action == "openWorldEditor")
		{
			resp.result = Workbench.OpenModule(WorldEditor);
			resp.message = "OpenModule(WorldEditor)";
			return resp;
		}

		if (req.action == "openScriptEditor")
		{
			resp.result = Workbench.OpenModule(ScriptEditor);
			resp.message = "OpenModule(ScriptEditor)";
			return resp;
		}

		if (req.action == "menu")
		{
			WBModuleDef mod;
			if (req.module == "script")
				mod = Workbench.GetModule(ScriptEditor);
			else
				mod = Workbench.GetModule(WorldEditor);

			if (!mod)
			{
				resp.status = "error";
				resp.message = "module not open: " + req.module;
				return resp;
			}

			array<string> parts = {};
			req.path.Split(">", parts, true);
			resp.result = mod.ExecuteAction(parts, false); // false: do not pull the module window to the front
			resp.message = "ExecuteAction " + req.path;
			return resp;
		}

		WorldEditor we = Workbench.GetModule(WorldEditor);
		if (!we)
		{
			resp.status = "error";
			resp.message = "World Editor not open (use openWorldEditor first)";
			return resp;
		}

		if (req.action == "openWorld")
		{
			resp.result = we.SetOpenedResource(req.path);
			resp.message = "SetOpenedResource " + req.path;
			return resp;
		}

		if (req.action == "play")
		{
			we.SwitchToGameMode(req.debugMode, false);
			resp.result = true;
			resp.message = "SwitchToGameMode called";
			return resp;
		}

		resp.status = "error";
		resp.message = "unknown action: " + req.action + " (openWorldEditor, openWorld, play, menu)";
		return resp;
	}
}
