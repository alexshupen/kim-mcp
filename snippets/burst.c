// kim_burst: engine screenshots every intervalMs (default 100) for sec seconds (default 2) into
// $profile:KimMCP/<name>_NNN. The server turns them into a GIF. Runs as a kept module.
class KimBurst
{
	static ref KimBurst s_Inst;

	string m_sName;
	int m_iEnd;
	int m_iInterval;
	int m_iNext;
	int m_iCount;

	void Start(string name, float sec, int intervalMs)
	{
		m_sName = name;
		m_iInterval = intervalMs;
		m_iEnd = System.GetTickCount() + (int)(sec * 1000);
		FileIO.MakeDirectory("$profile:KimMCP");
		GetGame().GetCallqueue().CallLater(Tick, 0, true);
	}

	void Stop()
	{
		if (GetGame())
			GetGame().GetCallqueue().Remove(Tick);
	}

	void Tick()
	{
		int now = System.GetTickCount();
		if (now > m_iEnd)
		{
			KimMCP_Log.Add("KIMBURST", string.Format("%1 done frames=%2", m_sName, m_iCount));
			Stop();
			return;
		}
		if (now < m_iNext)
			return;
		m_iNext = now + m_iInterval;
		string idx = m_iCount.ToString(3);
		System.MakeScreenshot("$profile:KimMCP/" + m_sName + "_" + idx);
		m_iCount++;
	}
}

void KimExecStop()
{
	if (KimBurst.s_Inst)
		KimBurst.s_Inst.Stop();
	KimBurst.s_Inst = null;
}

void KimExec(KimMCP_ExecCtx ctx)
{
	KimBurst.s_Inst = new KimBurst();
	KimBurst.s_Inst.Start(KimArg.S(ctx, "name", "burst"), KimArg.F(ctx, "sec", 2), KimArg.F(ctx, "intervalMs", 100));
	ctx.Out("burst started");
}
