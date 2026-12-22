// kim_import: register files that already sit inside an addon folder (FBX model, PNG/TGA texture, ...)
// with the Resource Manager: writes the .meta and builds the runtime resource (.xob, .edds) when build=1.
// file = absolute paths to register, rebuild = absolute paths that already have a .meta (the server checks:
// registering twice pops 'already registered' + 'Reimport failed'); both ';'-separated. Edit mode.
void KimExec(KimMCP_ExecCtx ctx)
{
	ResourceManager rm = Workbench.GetModule(ResourceManager);
	if (!rm)
	{
		ctx.Out("error: Resource Manager module not available");
		return;
	}
	bool build = KimArg.F(ctx, "build", 1) > 0;

	array<string> rebuild = {};
	KimArg.S(ctx, "rebuild").Split(";", rebuild, true);
	if (!rebuild.IsEmpty())
	{
		rm.RebuildResourceFiles(rebuild, "PC");
		foreach (string r : rebuild)
			ctx.Out(r + " already registered: rebuilt");
	}

	array<string> files = {};
	KimArg.S(ctx, "file").Split(";", files, true);
	foreach (string f : files)
	{
		bool ok = rm.RegisterResourceFile(f, build);
		rm.WaitForFile(f, 5000);
		MetaFile meta = rm.GetMetaFile(f);
		string guid = "no meta";
		if (meta)
			guid = meta.GetResourceID();
		ctx.Out(string.Format("%1 registered=%2 %3", f, ok, guid));
	}
}
