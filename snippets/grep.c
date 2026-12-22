// kim_grep: search script text in the game's virtual file system (base game .pak + loaded addons).
// text = substring (case-insensitive), path (default "Scripts/Game/"), ext (default ".c"),
// max = result lines (default 60), def=1 = only lines that look like a definition (class/modded/proto/void ... text).
class KimGrep
{
	ref array<string> files = {};

	void Cb(string path, FileAttribute attr)
	{
		files.Insert(path);
	}
}

void KimExec(KimMCP_ExecCtx ctx)
{
	string text = KimArg.S(ctx, "text");
	if (text.IsEmpty())
	{
		ctx.Out("error: text is empty");
		return;
	}
	text.ToLower();
	bool defOnly = KimArg.F(ctx, "def", 0) > 0;
	int max = KimArg.F(ctx, "max", 60);

	KimGrep g = new KimGrep();
	FileIO.FindFiles(g.Cb, KimArg.S(ctx, "path", "Scripts/Game/"), KimArg.S(ctx, "ext", ".c"));

	int hits = 0;
	int filesHit = 0;
	foreach (string f : g.files)
	{
		FileHandle h = FileIO.OpenFile(f, FileMode.READ);
		if (!h)
			continue;
		string line;
		int n = 0;
		bool fileCounted = false;
		while (h.ReadLine(line) >= 0)
		{
			n++;
			string l = line;
			l.ToLower();
			if (!l.Contains(text))
				continue;
			if (defOnly)
			{
				string t = l.Trim();
				if (!(t.StartsWith("class ") || t.StartsWith("modded ") || t.Contains("proto ") || t.StartsWith("void ") || t.StartsWith("static ") || t.StartsWith("override ") || t.StartsWith("bool ") || t.StartsWith("int ") || t.StartsWith("float ") || t.StartsWith("protected ") || t.StartsWith("enum ")))
					continue;
			}
			if (!fileCounted)
			{
				filesHit++;
				fileCounted = true;
			}
			hits++;
			if (hits <= max)
				ctx.Out(string.Format("%1:%2: %3", f, n, line.Trim()));
		}
		h.Close();
	}
	string more;
	if (hits > max)
		more = ", showing first " + max.ToString();
	ctx.Out(string.Format("== %1 hits in %2 files (searched %3 files)%4", hits, filesHit, g.files.Count(), more));
}
