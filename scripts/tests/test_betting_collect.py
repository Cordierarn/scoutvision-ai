"""
Collecte des cotes tenue par le quota (scripts/betting/collect.py) : budget, lots, reprise, pannes, état affiché.
Sans réseau : serveur OddsPapi simulé, horloge fixe, noms fictifs.

  python3 -m unittest tests.test_betting_collect -v        # ou : npm run test:data
"""

from __future__ import annotations

import datetime as dt
import json
import re
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest import mock

import pandas as pd

from betting import COMPETITIONS, TOURNAMENTS, archive, collect, cycle, fetch, product
from betting import client as cl

UTC = dt.timezone.utc
KEY = "cle-de-test-0000"
WORKFLOW = Path(__file__).resolve().parents[2] / ".github" / "workflows" / "betting-odds.yml"
JAN1 = dt.datetime(2027, 1, 1, tzinfo=UTC)
COMP_OF = {t: c for c, t in TOURNAMENTS.items()}


def fixtures(rows) -> pd.DataFrame:
    """rows : (identifiant, compétition, statut, coup d'envoi)."""
    return pd.DataFrame([{"fixture_id": f, "tournament_id": TOURNAMENTS[c], "competition": c, "season": "2026-27", "start_time": pd.Timestamp(at), "status_id": st,
                          "home_name": f"Club {f} A", "away_name": f"Club {f} B", "has_odds": True} for f, c, st, at in rows], columns=archive.FIXTURE_COLUMNS)


class Server:
    """OddsPapi simulé : compte d'après les règles publiées (compte et historiques non décomptés, un 429 l'est), refuse au-delà du
    quota, limite les lots à cinq tournois et un bookmaker, et ne sert l'historique que d'un match terminé."""

    def __init__(self, used=0, limit=250, plan="free", fx=(), fail=None, valid_until=None):
        self.used, self.limit, self.plan, self.fx, self.valid_until = used, limit, plan, list(fx), valid_until
        self.fail = dict(fail or {})          # endpoint → liste de (statut, corps) servis d'abord, ou exception
        self.calls: list[tuple[str, dict]] = []

    def __call__(self, url, params):
        endpoint = url.rsplit("/", 1)[1]
        params = dict(params)
        assert params.pop("apiKey") == KEY
        self.calls.append((endpoint, params))
        reply = lambda status, body: (status, {}, json.dumps(body).encode())
        if endpoint == "account":
            if self.fail.get("account"):
                return reply(*self.fail["account"].pop(0))
            return reply(200, {"api_key": KEY, "email": "x@y.z", "subscriptions": [{"plan": self.plan, "is_active": True, "request_limit": self.limit, "request_count": self.used, "valid_until": self.valid_until}]})
        if self.used >= self.limit:
            return reply(429, {"error": {"code": "REQUEST_LIMIT_EXCEEDED", "message": "Request limit exceeded"}})
        if endpoint != "historical-odds":
            self.used += 1
        if self.fail.get(endpoint):
            f = self.fail[endpoint].pop(0)
            if isinstance(f, Exception):
                raise f
            return reply(*f)
        if endpoint == "markets":
            return reply(200, [])
        if endpoint == "fixtures":
            return reply(200, [{"fixtureId": f, "tournamentId": TOURNAMENTS[c], "startTime": at, "statusId": st, "participant1Name": f"Club {f} A", "participant2Name": f"Club {f} B", "hasOdds": True}
                               for f, c, st, at in self.fx if params["from"] <= at <= params["to"]])
        if endpoint == "odds-by-tournaments":
            ids = [int(t) for t in params["tournamentIds"].split(",")]
            assert len(ids) <= 5 and "," not in params["bookmaker"]
            return reply(200, [{"fixtureId": f, "tournamentId": TOURNAMENTS[c], "startTime": at, "statusId": 0,
                                "bookmakerOdds": {params["bookmaker"]: {"bookmakerIsActive": True, "suspended": False, "markets": {"101": {"marketActive": True, "outcomes": {
                                    "101": {"players": {"0": {"price": 2.1, "active": True}}}, "102": {"players": {"0": {"price": 3.3, "active": True}}}}}}}}}
                               for f, c, st, at in self.fx if TOURNAMENTS[c] in ids and st == 0])
        if endpoint == "historical-odds":
            f, c, st, at = next(x for x in self.fx if x[0] == params["fixtureId"])
            if st != 2:
                return reply(403, {"error": {"code": "RESTRICTED_ACCESS", "message": "Restricted access to historical odds.", "details": "Historical odds are only available for finished fixtures on the free plan."}})
            before = (pd.Timestamp(at) - pd.Timedelta(minutes=3)).isoformat()
            return reply(200, {"fixtureId": f, "bookmakers": {"winamax.fr": {"markets": {"101": {"outcomes": {"101": {"players": {"0": [{"createdAt": before, "price": 2.0}], "9001": [{"createdAt": before, "price": 5.0}]}}}}}}}})
        raise AssertionError(endpoint)

    def count(self, endpoint):
        return sum(1 for e, _ in self.calls if e == endpoint)


class Sandbox(unittest.TestCase):
    """Dossier de recherche temporaire : aucun test ne lit ni n'écrit l'archive réelle."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        r = self.root = Path(self.tmp.name)
        for target, value in ((fetch, {"FIXTURES": r / "fixtures.parquet", "ODDS": r / "odds", "HISTORY_FETCHED": r / "history_fetched.json"}), (cycle, {"RESEARCH": r})):
            for name, v in value.items():
                p = mock.patch.object(target, name, v); p.start(); self.addCleanup(p.stop)
        p = mock.patch("betting.catalogue.load", lambda *a, **k: {}); p.start(); self.addCleanup(p.stop)
        p = mock.patch.object(fetch.load_history_fetched, "__defaults__", (r / "history_fetched.json",)); p.start(); self.addCleanup(p.stop)
        p = mock.patch.object(fetch.save_history_fetched, "__defaults__", (r / "history_fetched.json",)); p.start(); self.addCleanup(p.stop)
        self.state = r / "collect_state.json"

    def go(self, server, now, **kw):
        c = cl.OddsPapiClient(KEY, cache_dir=None, quota=cl.Quota.load(self.root / "quota.json", now=now), http=server, sleep=lambda s: None, now=lambda: now, max_attempts=2)
        out = StringIO()
        with redirect_stdout(out):
            code = collect.run(c, now, state_path=self.state, **kw)
        self.assertNotIn(KEY, out.getvalue())
        return code, out.getvalue(), collect.load_state(self.state)


NOW = dt.datetime(2026, 12, 9, 13, 5, tzinfo=UTC)
ELEVEN = [(f"f{i}", c, 0, f"2026-12-{10 + i % 5:02d}T20:00:00Z") for i, c in enumerate(COMPETITIONS)]


class BudgetTests(unittest.TestCase):
    def test_free_plan_resets_on_the_first_of_the_month_and_a_paid_one_at_its_renewal(self):
        acc = lambda **k: {"subscriptions": [{"is_active": True, "request_limit": 250, "request_count": 7, **k}]}
        self.assertEqual(collect.subscription(acc(plan="free", valid_until=None), NOW)["resetsAt"], JAN1)
        paid = collect.subscription(acc(plan="normal", valid_until="2026-12-28T09:00:00.000Z"), NOW)
        self.assertEqual(paid["resetsAt"], dt.datetime(2026, 12, 28, 9, tzinfo=UTC))
        for broken in ({}, {"subscriptions": []}, {"subscriptions": [{"is_active": True, "plan": "free"}]}):
            with self.assertRaises(cl.OddsPapiError):         # quota inconnu : jamais supposé plein
                collect.subscription(broken, NOW)

    def test_daily_share_keeps_a_reserve_and_counts_what_is_already_spent(self):
        first = dt.datetime(2026, 12, 1, 13, tzinfo=UTC)
        self.assertEqual(collect.day_budget(250, 0, first, JAN1), 8)              # (250 − 1) / 31
        self.assertEqual(collect.day_budget(246, 4, first, JAN1), 4)
        self.assertEqual(collect.day_budget(2, 0, first, JAN1), 0)
        self.assertEqual(collect.day_budget(9, 0, dt.datetime(2026, 12, 31, 20, tzinfo=UTC), JAN1), 8)

    def test_eleven_competitions_cost_three_requests(self):
        self.assertEqual(collect.requests_for(len(COMPETITIONS)), 3)

    def test_main_pass_covers_everything_then_the_night_pass_spends_nothing(self):
        fx = fixtures(ELEVEN)
        main = collect.plan_odds(fx, {}, 7, 200, NOW, main_done=False)
        self.assertEqual((main.level, len(main.competitions)), ("full", 11))
        night = collect.plan_odds(fx, {}, 7, 200, NOW.replace(hour=5, minute=50), main_done=False)
        self.assertEqual((night.level, night.competitions), ("none", []))

    def test_tight_budget_takes_the_nearest_kickoffs_and_fills_the_batch(self):
        fx = fixtures([(f"g{i}", c, 0, "2026-12-15T20:00:00Z") for i, c in enumerate(COMPETITIONS)] + [("n1", "UCL", 0, "2026-12-09T20:00:00Z"), ("n2", "ENG2", 0, "2026-12-09T19:45:00Z")])
        p = collect.plan_odds(fx, {}, 0, 6, NOW, main_done=False)                  # rien à dépenser aujourd'hui, mais des matchs ce soir
        self.assertEqual(p.level, "partial")
        self.assertEqual(p.competitions[:2], ["ENG2", "UCL"])
        self.assertEqual(len(p.competitions), 5)                                   # requête remplie : même coût
        self.assertEqual(collect.plan_odds(fx, {}, 0, 6, NOW, main_done=True).competitions, [])
        self.assertEqual(collect.plan_odds(fx, {}, 0, 0, NOW, main_done=False).reason, "quota épuisé jusqu'à la remise à zéro")

    def test_large_plan_keeps_every_pass_full(self):
        fx = fixtures(ELEVEN)
        for h, m in cycle.SLOTS:
            self.assertEqual(collect.plan_odds(fx, {}, 150, 4000, NOW.replace(hour=h, minute=m), main_done=False).level, "full")

    def test_a_dense_month_stays_under_the_free_quota_and_sees_every_match_day(self):
        start = dt.datetime(2026, 12, 1, tzinfo=UTC)
        rows = [(f"d{d}c{i}", c, 0, (start + dt.timedelta(days=d, hours=20)).isoformat()) for d in range(40) for i, c in enumerate(COMPETITIONS)]
        fx = fixtures(rows)                                                        # pire cas : les onze compétitions jouent chaque soir
        for hours in (cycle.SLOTS, ((6, 50), (12, 40), (16, 30), (19, 10))):        # créneaux prévus, puis retards observés
            used, pulls, last, seen = 0, {}, None, set()
            for d in range(31):
                begin, main = used, False
                for h, m in hours:
                    now = start + dt.timedelta(days=d, hours=h, minutes=m)
                    usable = lambda: 250 - used - collect.RESERVE
                    budget = lambda: min(collect.day_budget(250 - used, used - begin, now, JAN1), max(0, usable()))
                    if collect.fixtures_due(fx, last, budget(), usable(), now, main):
                        used, last = used + 1, now
                    p = collect.plan_odds(fx, pulls, budget(), usable(), now, main)
                    used += collect.requests_for(len(p.competitions))
                    pulls.update({c: now.isoformat() for c in p.competitions})
                    if p.competitions:
                        main, _ = True, seen.update((d, c) for c in p.competitions)
            self.assertLessEqual(used, 250 - collect.RESERVE)
            self.assertEqual(len(seen), 31 * 11)                                   # chaque compétition relevée chaque jour


class RunTests(Sandbox):
    def test_a_pass_costs_four_requests_and_a_restart_costs_nothing(self):
        s = Server(used=10, fx=ELEVEN)
        code, out, state = self.go(s, NOW)
        self.assertEqual(code, 0, out)
        self.assertEqual((s.count("fixtures"), s.count("odds-by-tournaments"), s.used), (1, 3, 14))
        self.assertEqual(sorted(state["last"]["competitions"]), sorted(COMPETITIONS))
        self.assertEqual(collect.public_state(state)["status"], "complete")
        code, _, state = self.go(s, NOW + dt.timedelta(minutes=20))                 # relance : cotes encore valables, rien n'est redemandé
        self.assertEqual((code, s.used, collect.public_state(state)["status"]), (0, 14, "complete"))

    def test_interrupted_pass_resumes_with_the_missing_batches_only(self):
        s = Server(used=10, fx=ELEVEN, fail={"odds-by-tournaments": []})
        real = s.__call__
        def cut(url, params, n=[0]):
            if url.endswith("odds-by-tournaments"):
                n[0] += 1
                if n[0] == 2:
                    raise KeyboardInterrupt
            return real(url, params)
        with self.assertRaises(KeyboardInterrupt):
            self.go(cut, NOW)
        first = set(collect.load_state(self.state)["pulls"])
        self.assertEqual(len(first), 5)                                            # le premier lot est écrit et noté
        before = s.count("odds-by-tournaments")
        code, _, _ = self.go(s, NOW + dt.timedelta(minutes=10))
        asked = {COMP_OF[int(t)] for e, p in s.calls if e == "odds-by-tournaments" for t in p["tournamentIds"].split(",")}
        self.assertEqual((code, s.count("odds-by-tournaments") - before, asked), (0, 2, set(COMPETITIONS)))

    def test_exhausted_quota_is_a_state_not_a_failure_and_the_account_still_answers(self):
        archive.write_fixtures(fixtures(ELEVEN), fetch.FIXTURES)
        s = Server(used=250, fx=ELEVEN)
        code, out, state = self.go(s, NOW)
        self.assertEqual((code, [e for e, _ in s.calls]), (0, ["account"]))         # aucun appel refusé d'avance
        self.assertEqual(collect.public_state(state)["status"], "exhausted")
        self.assertIn("::warning::", out)
        s.used = 0                                                                  # remise à zéro : le passage suivant repart seul
        code, _, state = self.go(s, dt.datetime(2027, 1, 1, 12, tzinfo=UTC))
        self.assertEqual(code, 0)
        self.assertGreater(s.used, 0)

    def test_server_quota_wins_over_an_optimistic_local_counter(self):
        archive.write_fixtures(fixtures(ELEVEN), fetch.FIXTURES)
        s = Server(used=100, fx=ELEVEN)
        s.limit = 100                                                               # épuisé entre `/account` et l'appel
        with mock.patch.object(collect, "subscription", lambda a, n: {"plan": "free", "limit": 250, "used": 100, "resetsAt": JAN1}):
            code, out, state = self.go(s, NOW)
        self.assertEqual(code, 0)
        self.assertEqual(s.count("odds-by-tournaments"), 0)                         # le 429 définitif de /fixtures suffit : aucune reprise
        self.assertEqual(s.count("fixtures"), 1)

    def test_last_requests_of_the_month_go_to_the_calendar_then_to_the_nearest_matches(self):
        """État réel du 23 décembre : 247 / 250 et un calendrier qui s'arrête neuf jours plus tôt. Sans calendrier, la référence sharp
        ne sait plus quelles compétitions relever : la première requête restante va aux rencontres."""
        archive.write_fixtures(fixtures([("o1", "ENG", 2, "2026-11-28T15:00:00Z")]), fetch.FIXTURES)
        s = Server(used=247, fx=[("o1", "ENG", 2, "2026-11-28T15:00:00Z"), ("t1", "ENG", 0, "2026-12-09T20:00:00Z"), ("t2", "ESP", 0, "2026-12-14T20:00:00Z")])
        code, _, state = self.go(s, NOW)
        self.assertEqual((code, s.count("fixtures"), s.count("odds-by-tournaments"), s.used), (0, 1, 1, 249))    # une requête gardée : historiques ouverts
        self.go(s, NOW + dt.timedelta(hours=3))
        self.assertEqual(s.used, 249)

    def test_plan_change_is_reported(self):
        self.go(Server(used=1483, limit=5000, plan="normal", fx=ELEVEN, valid_until="2026-12-30T00:00:00Z"), NOW)
        _, out, _ = self.go(Server(used=0, fx=ELEVEN), NOW + dt.timedelta(hours=16))
        self.assertIn("Le plan OddsPapi est passé de « normal » (5000 requêtes) à « free » (250 requêtes).", out)

    def test_every_provider_failure_is_reported_and_never_retried_in_a_loop(self):
        cases = {401: "INVALID_API_KEY", 403: "RESTRICTED_ACCESS", 500: "INTERNAL_ERROR", 503: "MAINTENANCE"}
        for status, error in cases.items():
            with self.subTest(status=status):
                body = {"error": {"code": error, "message": "Forbidden"}}
                s = Server(used=10, fx=ELEVEN, fail={"odds-by-tournaments": [(status, body)] * 9})
                self.state.unlink(missing_ok=True)
                code, out, state = self.go(s, NOW)
                self.assertEqual(code, 1)
                self.assertLessEqual(s.count("odds-by-tournaments"), 2)
                self.assertIn("::error::cotes", out)
                self.assertEqual(collect.public_state(state)["status"], "error")
                self.assertFalse(state["day"]["mainDone"])                          # le passage suivant du jour réessaie

    def test_timeout_and_unreadable_answer(self):
        s = Server(used=10, fx=ELEVEN, fail={"odds-by-tournaments": [TimeoutError("délai dépassé"), TimeoutError("délai dépassé")]})
        self.assertEqual(self.go(s, NOW)[0], 1)
        self.state.unlink()
        s = Server(used=10, fx=ELEVEN, fail={"odds-by-tournaments": [TimeoutError("délai dépassé")]})
        self.assertEqual(self.go(s, NOW)[0], 0)                                     # une reprise suffit

    def test_account_failure_spends_nothing(self):
        for status in (401, 500):
            s = Server(used=10, fx=ELEVEN, fail={"account": [(status, {"error": {"code": "X"}})] * 5})
            code, _, state = self.go(s, NOW)
            self.assertEqual((code, s.used, collect.public_state(state)["status"]), (1, 10, "error"))

    def test_rate_limit_waits_and_resumes(self):
        s = Server(used=10, fx=ELEVEN, fail={"odds-by-tournaments": [(429, {"error": {"code": "RATE_LIMITED", "retryMs": 180}})]})
        code, _, _ = self.go(s, NOW)
        self.assertEqual((code, s.count("odds-by-tournaments")), (0, 4))

    def test_partial_answer_names_the_competitions_without_odds(self):
        fx = fixtures(ELEVEN)
        archive.write_fixtures(fx, fetch.FIXTURES)
        s = Server(used=10, fx=[f for f in ELEVEN if f[1] != "POR"])
        code, out, state = self.go(s, NOW)
        self.assertEqual(state["last"]["withoutOdds"], ["POR"])
        self.assertIn("Aucune cote Winamax reçue pour : POR", out)

    def test_history_of_presumed_finished_matches_is_free_and_skips_unfinished_ones(self):
        played = [("p1", "ENG", 2, "2026-12-08T20:00:00Z"), ("p2", "ESP", 0, "2026-12-08T20:00:00Z")]     # p2 : reporté, non terminé pour le serveur
        archive.write_fixtures(fixtures([(f, c, 0, at) for f, c, _, at in played] + ELEVEN), fetch.FIXTURES)
        s = Server(used=10, fx=played + ELEVEN)
        s.fail["fixtures"] = [(200, [])]                                            # statuts non relus
        code, out, _ = self.go(s, NOW)
        self.assertEqual((code, s.count("historical-odds"), s.used), (0, 2, 14))
        self.assertEqual(list(fetch.load_history_fetched()), ["p1"])                # p2 sera redemandé
        odds = pd.read_parquet(self.root / "odds" / "ENG" / "2026-27.parquet")
        self.assertTrue(odds["player_id"].isna().all())                             # marchés joueurs hors périmètre

    def test_missing_week_is_read_later_without_taking_the_odds_of_the_day(self):
        old = fixtures([("o1", "ENG", 2, "2026-11-28T15:00:00Z")])
        archive.write_fixtures(old, fetch.FIXTURES)
        s = Server(used=245, fx=ELEVEN)                                             # budget nul : le trou est noté, pas comblé
        _, _, state = self.go(s, NOW)
        self.assertEqual(state["fixturesGap"], ["2026-11-29", "2026-12-08"])
        self.assertEqual(s.count("fixtures"), 1)
        s.used = 0
        _, _, state = self.go(s, dt.datetime(2026, 12, 10, 13, tzinfo=UTC))
        self.assertIsNone(state["fixturesGap"])

    def test_trial_cap(self):
        s = Server(used=10, fx=ELEVEN)
        code, _, state = self.go(s, NOW, max_requests=0, history=False)
        self.assertEqual((code, s.used), (0, 10))
        self.assertEqual(s.count("historical-odds"), 0)


class IntegrityTests(unittest.TestCase):
    def live(self, bk=None, market=None, outcome=None):
        return {"fixtureId": "f1", "bookmakerOdds": {"winamax.fr": {**(bk or {}), "markets": {"101": {**(market or {}), "outcomes": {
            "101": {"players": {"0": {"price": 2.1, **(outcome or {})}}}, "102": {"players": {"0": {"price": 3.2}}}}}}}}}

    def test_suspended_or_withdrawn_odds_are_not_current_odds(self):
        n = lambda **k: len(archive.flatten_live(self.live(**k), NOW, stamp="observed"))
        self.assertEqual(n(), 2)                                                    # drapeaux absents : rien n'est retiré
        self.assertEqual(n(bk={"bookmakerIsActive": True, "suspended": False}, market={"marketActive": True}, outcome={"active": True}), 2)
        self.assertEqual(n(bk={"suspended": True}), 0)
        self.assertEqual(n(bk={"bookmakerIsActive": False}), 0)
        self.assertEqual(n(market={"marketActive": False}), 0)
        self.assertEqual(n(outcome={"active": False}), 1)
        self.assertEqual(n(outcome={"price": None}), 1)                             # cote manquante : absente, jamais zéro

    def test_public_state_holds_no_error_detail(self):
        state = {"last": {"at": "2026-12-09T13:05:00+00:00", "level": "none", "reason": "x", "competitions": [], "withoutOdds": [], "requests": 0, "errors": ["cotes : https://exemple.test"]},
                 "quota": {"plan": "free", "limit": 250, "used": 20, "resetsAt": "2027-01-01T00:00:00+00:00", "checkedAt": "x"}, "pulls": {"ENG": "2026-12-08T10:00:00+00:00"}}
        self.assertNotIn("exemple", json.dumps(collect.public_state(state)))
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "index.json"
            p.write_text('{"matches":[{"matchId":"m1"}],"schemaVersion":"2.0.0"}', encoding="utf-8")
            collect.annotate(state, p)
            out = json.loads(p.read_text(encoding="utf-8"))
        self.assertEqual(out["collection"]["status"], "error")
        self.assertEqual(out["matches"], [{"matchId": "m1"}])

    def test_collection_modules_are_outside_the_engine_fingerprint(self):
        for name in ("collect", "client", "fetch", "archive", "sharpfeed", "cycle"):
            self.assertNotIn(name, product.ENGINE_MODULES)


class WorkflowTests(unittest.TestCase):
    text = WORKFLOW.read_text(encoding="utf-8")

    def test_no_failure_blocks_settlement_and_none_is_hidden(self):
        steps = re.split(r"\n      - ", self.text)
        for key in ("cotes", "sharp", "resultats", "suggestions"):
            step = next(s for s in steps if f"\n        id: {key}\n" in s)
            self.assertIn("continue-on-error: true", step)
            self.assertIn(f"steps.{key}.outcome", steps[-1])
        self.assertIn("exit 1", steps[-1])
        self.assertIn("Verdict du passage", steps[-1])

    def test_trial_never_publishes(self):
        steps = re.split(r"\n      - ", self.text)
        publishing = [s for s in steps if "gh release upload" in s or "release.py patch" in s]
        self.assertEqual(len(publishing), 2)
        for s in publishing:
            self.assertIn("!inputs.essai", s)


if __name__ == "__main__":
    unittest.main()
