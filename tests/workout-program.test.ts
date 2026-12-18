import test from 'node:test';
import assert from 'node:assert/strict';
import { latestProgram } from '../lib/program.ts';
import type { PlanVersion } from '../lib/journal.ts';
const plan = (id:string, planId:string, version:number, createdAt:string):PlanVersion => ({id,planId,version,createdAt,name:id,prescription:{exercises:[],intervals:[]}});
test('default program uses latest version per plan then most recently updated program, never input order', () => {
 const plans=[plan('old','a',1,'2026-10-06T12:00:00Z'),plan('new','a',2,'2026-10-06T11:00:00Z'),plan('other','b',1,'2026-10-05T12:00:00Z')];
 assert.equal(latestProgram(plans)?.id,'new');
 assert.equal(latestProgram([...plans].reverse())?.id,'new');
 assert.equal(latestProgram([]),null);
});
test('default respects instants across timezone offsets', () => {
 assert.equal(latestProgram([plan('later','a',1,'2026-10-06T09:00:00-07:00'),plan('earlier','b',1,'2026-10-06T15:00:00Z')])?.id,'later');
});
test('strength default excludes interval-only plans and does not resurrect superseded strength versions', () => {
 const strength=plan('strength','a',1,'2026-10-01T00:00:00Z');strength.prescription.exercises=[{id:'x',name:'Row',notes:null,sets:[{reps:8,weight:null,weightUnit:null,durationSeconds:null,distanceMeters:null,restSeconds:60}]}];
 const other=plan('interval','b',1,'2026-10-02T00:00:00Z');other.prescription.intervals=[{id:'i',label:'Run',rounds:1,workSeconds:60,restSeconds:0,distanceMeters:null}];
 assert.equal(latestProgram([strength,other],true)?.id,'strength');
 assert.equal(latestProgram([strength,plan('revised','a',2,'2026-10-03T00:00:00Z'),other],true),null);
});
