// kim_find: files in the game's virtual file system (base game + loaded addons).
// path (default "Prefabs/"), ext (default ".et"), name = substring filter (case-insensitive), max (default 200).
class KimFiles
{
	ref array<string> found = {};
	string filter;
	int max;

	void Cb(string path, FileAttribute attr)
	{
		if (found.Count() >= max)
			return;
		string l = path;
		l.ToLower();
		if (filter.IsEmpty() || l.Contains(filter))
			found.Insert(path);
	}
}

void KimExec(KimMCP_ExecCtx ctx)
{
	KimFiles f = new KimFiles();
	f.filter = KimArg.S(ctx, "name");
	f.filter.ToLower();
	f.max = KimArg.F(ctx, "max", 200);
	FileIO.FindFiles(f.Cb, KimArg.S(ctx, "path", "Prefabs/"), KimArg.S(ctx, "ext", ".et"));
	foreach (string p : f.found)
		ctx.Out(p);
	if (f.found.Count() >= f.max)
		ctx.Out("(stopped at max)");
}
