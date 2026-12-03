/**
 * Flux PKCE des liens d'e-mail : chiffrement du vérificateur, usage unique, expiration (sans réseau ni base).
 */
import { describe, expect, it } from 'vitest';
import { FLOW_ID_PATTERN, createPkceFlowStore, flowIdHash, memoryFlowTable, newFlowId, openMaterial, sealMaterial } from './pkceFlows';

const material = { sdkFlowId: 'flux-sdk-fictif', entries: { 'tessera-flow-flux-sdk-fictif-code-verifier': 'verificateur-fictif-0123456789' } };

describe('identifiant de flux', () => {
  it('aléatoire, 256 bits, base64url ; empreinte distincte et stable', () => {
    const a = newFlowId();
    const b = newFlowId();
    expect(a).toMatch(FLOW_ID_PATTERN);
    expect(a).not.toBe(b);
    expect(flowIdHash(a)).toMatch(FLOW_ID_PATTERN);
    expect(flowIdHash(a)).not.toBe(a);
    expect(flowIdHash(a)).toBe(flowIdHash(a));
  });
});

describe('chiffrement du vérificateur', () => {
  it('aller-retour avec le bon identifiant ; vérificateur illisible dans le texte chiffré', () => {
    const f = newFlowId();
    const sealed = sealMaterial(f, material);
    expect(sealed).not.toContain('verificateur');
    expect(Buffer.from(sealed, 'base64url').toString('latin1')).not.toContain('verificateur');
    expect(openMaterial(f, sealed)).toEqual(material);
    expect(sealMaterial(f, material)).not.toBe(sealed); // vecteur d'initialisation aléatoire
  });

  it('mauvais identifiant, contenu altéré ou tronqué : refusé', () => {
    const f = newFlowId();
    const sealed = sealMaterial(f, material);
    expect(openMaterial(newFlowId(), sealed)).toBeNull();
    const raw = Buffer.from(sealed, 'base64url');
    raw[raw.length - 1] ^= 1;
    expect(openMaterial(f, raw.toString('base64url'))).toBeNull();
    expect(openMaterial(f, sealed.slice(0, 20))).toBeNull();
    expect(openMaterial(f, '')).toBeNull();
  });
});

describe('magasin des flux', () => {
  it('usage unique ; identifiant malformé ou inconnu : null', async () => {
    const table = memoryFlowTable();
    const store = createPkceFlowStore(table);
    const f = newFlowId();
    await store.save(f, 'signup', material, 60_000);
    expect([...table.rows.keys()]).toEqual([flowIdHash(f)]);
    expect(await store.take('court')).toBeNull();
    expect(await store.take(newFlowId())).toBeNull();
    expect(await store.take(f)).toEqual({ kind: 'signup', material, expired: false });
    expect(await store.take(f)).toBeNull();
  });

  it('identifiant malformé refusé à l\'enregistrement', async () => {
    await expect(createPkceFlowStore(memoryFlowTable()).save('court', 'signup', material, 60_000)).rejects.toThrow();
  });

  it('expiration (horloge figée) : signalée à la lecture, ligne consommée ; purge au-delà d\'un jour', async () => {
    let t = Date.UTC(2026, 0, 10, 12);
    const table = memoryFlowTable();
    const store = createPkceFlowStore(table, () => t);
    const a = newFlowId();
    const b = newFlowId();
    await store.save(a, 'recovery', material, 3600_000);
    await store.save(b, 'recovery', material, 3600_000);
    t += 3600_000;
    expect(await store.take(a)).toEqual({ kind: 'recovery', material, expired: true });
    expect(table.rows.size).toBe(1);
    t += 25 * 3600_000;
    await store.save(newFlowId(), 'signup', material, 60_000);
    expect(await store.take(b)).toBeNull();
  });
});
