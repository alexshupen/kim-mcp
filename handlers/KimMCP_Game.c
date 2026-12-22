// KimMCP_Game: play-mode actions (log buffer, flags, and the runtime tools added on top).
// action names are listed in the server's tool descriptions.
// Dev addon only. Never ship this folder in a release mod.

class KimMCP_GameRequest : JsonApiStruct
{
	string action;
	string name;
	string value;
	string filter;
	int since;
	int max;

	void KimMCP_GameRequest()
	{
		RegV("action");
		RegV("name");
		RegV("value");
		RegV("filter");
		RegV("since");
		RegV("max");
	}
}

class KimMCP_GameResponse : JsonApiStruct
{
	string status;
	string message;
	int seq;
	string output;

	void KimMCP_GameResponse()
	{
		RegV("status");
		RegV("message");
		RegV("seq");
		RegV("output");
	}
}

class KimMCP_Game : NetApiHandler
{
	override JsonApiStruct GetRequest()
	{
		return new KimMCP_GameRequest();
	}

	override JsonApiStruct GetResponse(JsonApiStruct request)
	{
		KimMCP_GameRequest req = KimMCP_GameRequest.Cast(request);
		KimMCP_GameResponse resp = new KimMCP_GameResponse();
		resp.status = "ok";

		if (req.action == "log")
		{
			int max = req.max;
			if (max <= 0)
				max = 200;
			array<string> lines = {};
			resp.seq = KimMCP_Log.Read(req.since, req.filter, max, lines);
			resp.output = Join(lines);
			resp.message = string.Format("%1 lines", lines.Count());
			return resp;
		}

		if (req.action == "clearLog")
		{
			KimMCP_Log.Clear();
			return resp;
		}

		if (req.action == "setFlag")
		{
			KimMCP_Log.SetFlag(req.name, req.value);
			resp.message = KimMCP_Log.FlagsText();
			return resp;
		}

		if (req.action == "flags")
		{
			resp.message = KimMCP_Log.FlagsText();
			return resp;
		}

		resp.status = "error";
		resp.message = "unknown action: " + req.action;
		return resp;
	}

	static string Join(array<string> lines)
	{
		string s;
		foreach (int i, string l : lines)
		{
			if (i > 0)
				s += "\n";
			s += l;
		}
		return s;
	}
}
