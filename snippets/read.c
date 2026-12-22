// kim_read: read a text file from the game's virtual file system (base game .pak included).
// path, grep = only lines containing it (case-insensitive), from / count = line range (default 1 / 400).
void KimExec(KimMCP_ExecCtx ctx)
{
	string path = KimArg.S(ctx, "path");
	FileHandle f = FileIO.OpenFile(path, FileMode.READ);
	if (!f)
	{
		ctx.Out("error: cannot open " + path);
		return;
	}
	string grep = KimArg.S(ctx, "grep");
	grep.ToLower();
	int from = KimArg.F(ctx, "from", 1);
	int count = KimArg.F(ctx, "count", 400);
	int n = 0;
	int shown = 0;
	string line;
	while (f.ReadLine(line) >= 0 && shown < count)
	{
		n++;
		if (n < from)
			continue;
		if (!grep.IsEmpty())
		{
			string l = line;
			l.ToLower();
			if (!l.Contains(grep))
				continue;
		}
		ctx.Out(n.ToString() + ": " + line);
		shown++;
	}
	f.Close();
}
