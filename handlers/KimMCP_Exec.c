// KimMCP_Exec: run Enforce Script that the agent just wrote, at once.
// ScriptModule.CompileScript compiles the text into its own child module of WorkbenchGame, so a
// syntax error comes back as text instead of breaking the WorkbenchGame module (a failed full
// reload kills every Net API handler, these included). The text must define
//   void KimExec(KimMCP_ExecCtx ctx)
// the server wraps plain statements into it.
// Dev addon only. Never ship this folder in a release mod.

class KimMCP_ExecCtx
{
	string arg;
	ref array<string> lines = {};

	void Out(string s)
	{
		lines.Insert(s);
	}
}

class KimMCP_ExecRequest : JsonApiStruct
{
	string code;
	string arg;
	string parent; // "wbgame" (default: sees Game, WorkbenchGame, World Editor API) or "game"
	bool keep;     // keep the compiled module alive (for code that registers per-frame callbacks)
	bool unkeep;   // call KimExecStop() in every kept module, then free them all

	void KimMCP_ExecRequest()
	{
		RegV("keep");
		RegV("unkeep");
		RegV("code");
		RegV("arg");
		RegV("parent");
	}
}

class KimMCP_ExecResponse : JsonApiStruct
{
	string status;
	string error;
	int errorLine;
	bool called;
	string output;

	void KimMCP_ExecResponse()
	{
		RegV("status");
		RegV("error");
		RegV("errorLine");
		RegV("called");
		RegV("output");
	}
}

class KimMCP_Exec : NetApiHandler
{
	// A module whose code sits in the call queue must outlive this call, or the engine calls freed code.
	protected static ref array<ref ScriptModule> s_aKept;

	static int UnkeepAll()
	{
		if (!s_aKept)
			return 0;
		int n = s_aKept.Count();
		int ret;
		foreach (ScriptModule m : s_aKept)
			m.Call(null, "KimExecStop", false, ret);
		s_aKept.Clear();
		return n;
	}

	override JsonApiStruct GetRequest()
	{
		return new KimMCP_ExecRequest();
	}

	override JsonApiStruct GetResponse(JsonApiStruct request)
	{
		KimMCP_ExecRequest req = KimMCP_ExecRequest.Cast(request);
		KimMCP_ExecResponse resp = new KimMCP_ExecResponse();

		if (req.unkeep)
		{
			resp.status = "ok";
			resp.output = string.Format("freed %1 kept module(s)", UnkeepAll());
			return resp;
		}

		ScriptModule parent;
		if (req.parent == "game" && GetGame())
			parent = GetGame().GetScriptModule();
		else
			parent = Workbench.GetWBGameScriptModule();

		string err;
		int line;
		ScriptModule mod = ScriptModule.CompileScript(parent, req.code, err, line);
		if (!mod)
		{
			resp.status = "compileError";
			resp.error = err;
			resp.errorLine = line;
			return resp;
		}

		KimMCP_ExecCtx ctx = new KimMCP_ExecCtx();
		ctx.arg = req.arg;
		int ret;
		resp.called = mod.Call(null, "KimExec", false, ret, ctx);
		resp.status = "ok";
		if (req.keep)
		{
			if (!s_aKept)
				s_aKept = {};
			s_aKept.Insert(mod);
		}

		string joined;
		foreach (int i, string s : ctx.lines)
		{
			if (i > 0)
				joined += "\n";
			joined += s;
		}
		resp.output = joined;
		return resp;
	}
}
