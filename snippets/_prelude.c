// Prepended to every snippet that kim-mcp runs through kim_exec.
// ctx.arg holds "key=value" lines; vectors are "x y z".

class KimArg
{
	static string S(KimMCP_ExecCtx ctx, string key, string def = "")
	{
		array<string> lines = {};
		ctx.arg.Split("\n", lines, true);
		foreach (string l : lines)
		{
			int i = l.IndexOf("=");
			if (i > 0 && l.Substring(0, i) == key)
				return l.Substring(i + 1, l.Length() - i - 1);
		}
		return def;
	}

	static float F(KimMCP_ExecCtx ctx, string key, float def = 0)
	{
		string s = S(ctx, key);
		if (s.IsEmpty())
			return def;
		return s.ToFloat();
	}

	static bool Has(KimMCP_ExecCtx ctx, string key)
	{
		return !S(ctx, key).IsEmpty();
	}

	static vector V(KimMCP_ExecCtx ctx, string key, vector def = vector.Zero)
	{
		string s = S(ctx, key);
		if (s.IsEmpty())
			return def;
		s.Replace(",", " ");
		s.Replace("<", "");
		s.Replace(">", "");
		return s.ToVector();
	}

	static IEntity Player()
	{
		if (!GetGame() || !GetGame().GetPlayerController())
			return null;
		return GetGame().GetPlayerController().GetControlledEntity();
	}

	static string Prefab(IEntity e)
	{
		if (!e || !e.GetPrefabData())
			return "?";
		return e.GetPrefabData().GetPrefabName();
	}
}
