// kim_char: the player character's health, bleeding, faction, held item and inventory.
// action = state (default) | heal | give (prefab=...) | items
void KimExec(KimMCP_ExecCtx ctx)
{
	IEntity pl = KimArg.Player();
	if (!pl)
	{
		ctx.Out("error: no player");
		return;
	}
	string action = KimArg.S(ctx, "action", "state");

	SCR_InventoryStorageManagerComponent inv = SCR_InventoryStorageManagerComponent.Cast(pl.FindComponent(SCR_InventoryStorageManagerComponent));
	SCR_CharacterDamageManagerComponent dm = SCR_CharacterDamageManagerComponent.Cast(pl.FindComponent(SCR_CharacterDamageManagerComponent));

	if (action == "give")
	{
		if (!inv)
		{
			ctx.Out("error: no inventory manager");
			return;
		}
		string prefab = KimArg.S(ctx, "prefab");
		int count = KimArg.F(ctx, "count", 1);
		bool ok = inv.TrySpawnPrefabToStorage(prefab, null, -1, EStoragePurpose.PURPOSE_ANY, null, count);
		ctx.Out("give " + prefab + " x" + count + " -> " + ok.ToString());
		return;
	}

	if (action == "heal")
	{
		if (dm)
		{
			dm.FullHeal();
			ctx.Out("healed");
		}
		return;
	}

	if (action == "state")
	{
		ctx.Out("prefab " + KimArg.Prefab(pl));
		ctx.Out("pos " + pl.GetOrigin().ToString());
		if (dm)
			ctx.Out(string.Format("health %1 bleeding %2", dm.GetHealthScaled(), dm.IsBleeding()));

		FactionAffiliationComponent fa = FactionAffiliationComponent.Cast(pl.FindComponent(FactionAffiliationComponent));
		if (fa && fa.GetAffiliatedFaction())
			ctx.Out("faction " + fa.GetAffiliatedFaction().GetFactionKey());

		ChimeraCharacter ch = ChimeraCharacter.Cast(pl);
		if (ch && ch.GetCharacterController())
		{
			CharacterControllerComponent c = ch.GetCharacterController();
			ctx.Out(string.Format("stance %1 raised %2 ads %3 sprint %4 3rdPerson %5 gadget %6", c.GetStance(), c.IsWeaponRaised(), c.IsWeaponADS(), c.IsSprinting(), c.IsInThirdPersonView(), c.IsGadgetInHands()));
			BaseWeaponManagerComponent wm = c.GetWeaponManagerComponent();
			if (wm && wm.GetCurrentWeapon())
				ctx.Out("weapon " + KimArg.Prefab(wm.GetCurrentWeapon().GetOwner()));
		}
	}

	if (inv)
	{
		array<IEntity> items = {};
		inv.GetItems(items);
		ctx.Out(string.Format("items %1", items.Count()));
		int max = KimArg.F(ctx, "max", 60);
		foreach (int i, IEntity it : items)
		{
			if (i >= max)
			{
				ctx.Out("  ...");
				break;
			}
			ctx.Out("  " + KimArg.Prefab(it));
		}
	}
}
