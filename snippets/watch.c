// kim_watch (play mode): every intervalMs (default 100) for sec seconds (default 60), scan characters and
// vehicles within radius (default 200 m) of center (default: the player) and log changes to the kim_log
// buffer under tag (default KIMWATCH): NEW, GONE, DEAD, HEALTH a->b, ENTER / EXIT (vehicle), PLAYER_VEHICLE.
// Polling instead of engine invokers: invoker signatures change between game versions, this does not.
class KimWatchItem
{
	string name;
	bool dead;
	float health;
	string vehicle;
	vector pos;
}

class KimWatcher
{
	static ref KimWatcher s_Inst;

	string m_sTag;
	vector m_vCenter;
	bool m_bFollowPlayer;
	float m_fRadius;
	int m_iEnd;
	int m_iInterval;
	int m_iNext;
	string m_sGen; // generation id: a newer kim_watch call stops this one (each call is its own kept module)
	ref map<string, ref KimWatchItem> m_mItems = new map<string, ref KimWatchItem>();
	ref array<IEntity> m_aFound = {};
	bool m_bFirst = true;

	void Start(KimMCP_ExecCtx ctx)
	{
		m_sTag = KimArg.S(ctx, "tag", "KIMWATCH");
		m_fRadius = KimArg.F(ctx, "radius", 200);
		m_iInterval = KimArg.F(ctx, "intervalMs", 100);
		m_iEnd = System.GetTickCount() + (int)(KimArg.F(ctx, "sec", 60) * 1000);
		m_bFollowPlayer = !KimArg.Has(ctx, "center");
		m_vCenter = KimArg.V(ctx, "center");
		m_sGen = System.GetTickCount().ToString();
		KimMCP_Log.SetFlag("kimwatch_gen", m_sGen);
		GetGame().GetCallqueue().CallLater(Tick, 0, true);
	}

	void Stop()
	{
		if (GetGame())
			GetGame().GetCallqueue().Remove(Tick);
	}

	bool Cb(IEntity e)
	{
		if (ChimeraCharacter.Cast(e) || Vehicle.Cast(e))
			m_aFound.Insert(e);
		return true;
	}

	void Tick()
	{
		int now = System.GetTickCount();
		if (KimMCP_Log.FlagValue("kimwatch_gen") != m_sGen)
		{
			KimMCP_Log.Add(m_sTag, "stopped: a newer kim_watch started");
			Stop();
			return;
		}
		if (now > m_iEnd)
		{
			KimMCP_Log.Add(m_sTag, "done");
			Stop();
			return;
		}
		if (now < m_iNext)
			return;
		m_iNext = now + m_iInterval;

		IEntity pl = KimArg.Player();
		if (m_bFollowPlayer && pl)
			m_vCenter = pl.GetOrigin();

		m_aFound.Clear();
		GetGame().GetWorld().QueryEntitiesBySphere(m_vCenter, m_fRadius, Cb, null, EQueryEntitiesFlags.DYNAMIC);

		map<string, bool> seen = new map<string, bool>();
		foreach (IEntity e : m_aFound)
		{
			string id = e.GetID().ToString();
			seen.Set(id, true);

			KimWatchItem cur = new KimWatchItem();
			cur.name = KimArg.Prefab(e);
			int slash = cur.name.LastIndexOf("/");
			if (slash >= 0)
				cur.name = cur.name.Substring(slash + 1, cur.name.Length() - slash - 1);
			if (e == pl)
				cur.name = "PLAYER " + cur.name;
			cur.pos = e.GetOrigin();

			DamageManagerComponent dm = DamageManagerComponent.Cast(e.FindComponent(DamageManagerComponent));
			if (dm)
				cur.health = dm.GetHealthScaled();
			ChimeraCharacter ch = ChimeraCharacter.Cast(e);
			if (ch && ch.GetCharacterController())
				cur.dead = ch.GetCharacterController().IsDead();
			else if (dm)
				cur.dead = dm.GetState() == EDamageState.DESTROYED;
			if (ch)
			{
				IEntity v = CompartmentAccessComponent.GetVehicleIn(ch);
				if (v)
					cur.vehicle = KimArg.Prefab(v);
			}

			KimWatchItem old = m_mItems.Get(id);
			if (!old)
			{
				if (!m_bFirst)
					KimMCP_Log.Add(m_sTag, string.Format("NEW %1 at %2", cur.name, cur.pos));
			}
			else
			{
				if (cur.dead && !old.dead)
					KimMCP_Log.Add(m_sTag, string.Format("DEAD %1 at %2", cur.name, cur.pos));
				if (Math.AbsFloat(cur.health - old.health) >= 0.05)
					KimMCP_Log.Add(m_sTag, string.Format("HEALTH %1 %2 -> %3", cur.name, old.health, cur.health));
				if (cur.vehicle != old.vehicle)
				{
					if (cur.vehicle.IsEmpty())
						KimMCP_Log.Add(m_sTag, string.Format("EXIT %1 from %2", cur.name, old.vehicle));
					else
						KimMCP_Log.Add(m_sTag, string.Format("ENTER %1 into %2", cur.name, cur.vehicle));
				}
			}
			m_mItems.Set(id, cur);
		}

		array<string> gone = {};
		foreach (string id, KimWatchItem it : m_mItems)
		{
			if (!seen.Contains(id))
				gone.Insert(id);
		}
		foreach (string g : gone)
		{
			KimMCP_Log.Add(m_sTag, string.Format("GONE %1 (last at %2)", m_mItems.Get(g).name, m_mItems.Get(g).pos));
			m_mItems.Remove(g);
		}

		if (m_bFirst)
		{
			KimMCP_Log.Add(m_sTag, string.Format("start: %1 characters/vehicles within %2 m of %3", m_mItems.Count(), m_fRadius, m_vCenter));
			m_bFirst = false;
		}
	}
}

void KimExecStop()
{
	if (KimWatcher.s_Inst)
		KimWatcher.s_Inst.Stop();
	KimWatcher.s_Inst = null;
}

void KimExec(KimMCP_ExecCtx ctx)
{
	if (!GetGame().InPlayMode())
	{
		ctx.Out("error: play mode only");
		return;
	}
	KimWatcher.s_Inst = new KimWatcher();
	KimWatcher.s_Inst.Start(ctx);
	ctx.Out("watching; read with kim_log filter=" + KimArg.S(ctx, "tag", "KIMWATCH"));
}
