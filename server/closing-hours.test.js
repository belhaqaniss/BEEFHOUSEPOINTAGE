import test from 'node:test';
import assert from 'node:assert/strict';
import {closingLimit,countedDeparture,countedShiftMilliseconds as duration} from './closing-hours.js';
import {buildEmployeeMonthReport,buildEmployeeRangeReport} from './employee-hours.js';
test('October unchanged, November weekdays midnight and Saturdays 01:00',()=>{
  assert.equal(duration('2026-10-31T20:00:00+01:00','2026-11-01T02:30:00+01:00','2026-10-31'),390*60000);
  assert.equal(duration('2026-11-01T20:00:00+01:00','2026-11-02T02:30:00+01:00','2026-11-01'),270*60000);
  assert.equal(duration('2026-11-06T20:00:00+01:00','2026-11-07T02:30:00+01:00','2026-11-06'),270*60000);
  assert.equal(duration('2026-11-02T20:00:00+01:00','2026-11-03T02:30:00+01:00','2026-11-02'),240*60000);
  assert.equal(duration('2026-11-07T20:00:00+01:00','2026-11-08T02:30:00+01:00','2026-11-07'),300*60000);
  assert.equal(duration('2026-11-08T20:00:00+01:00','2026-11-08T23:30:00+01:00','2026-11-08'),210*60000);
});
test('real daylight saving offsets at 01:00 and no negative or open durations',()=>{
  assert.equal(closingLimit('2027-03-27'),Infinity);
  assert.equal(duration('2027-03-27T23:00:00+01:00','2027-03-28T04:00:00+02:00','2027-03-27'),240*60000);
  assert.equal(closingLimit('2027-07-03'),Infinity);
  assert.equal(duration('2026-11-02T00:45:00+01:00','2026-11-02T01:00:00+01:00','2026-11-01'),0);
  assert.equal(duration('2026-11-01T12:00:00Z','2026-11-01T11:00:00Z','2026-11-01'),0);
});
test('monthly and range totals agree; original departures preserved',()=>{
  const events=[{id:1,type:'Arrivée',timestamp:'2026-11-07T20:00:00+01:00',workDate:'2026-11-07'},{id:2,type:'Départ',timestamp:'2026-11-08T02:30:00+01:00',workDate:'2026-11-07'}];
  const original=JSON.stringify(events),month=buildEmployeeMonthReport(events,'2026-11','2026-11-30');
  assert.equal(month.totalMinutes,300);assert.equal(month.eveningMinutes,300);assert.equal(month.days[6].minutes,300);
  assert.equal(month.days[6].shifts[0].end,events[1].timestamp);
  assert.equal(buildEmployeeRangeReport(events,'2026-11-01','2026-11-30').totalMinutes,300);
  assert.equal(JSON.stringify(events),original);
});
test('departure display is capped in Paris while retaining the original value',()=>{
  const original='2026-11-27T02:30:00+01:00';
  assert.equal(countedDeparture(original,'2026-11-26'),'2026-11-26T23:00:00.000Z');
  assert.equal(countedDeparture('2026-11-29T02:00:00+01:00','2026-11-28'),'2026-11-29T00:00:00.000Z');
  assert.equal(countedDeparture('2026-11-01T02:30:00+01:00','2026-10-31'),'2026-11-01T01:30:00.000Z');
  assert.equal(countedDeparture('2026-11-26T22:00:00+01:00','2026-11-26'),'2026-11-26T21:00:00.000Z');
  assert.equal(original,'2026-11-27T02:30:00+01:00');
});

test('kitchen Tuesdays and Wednesdays end at 01:00 from November',()=>{
  const kitchen={id:999,first:'Abdel',last:'Mansri',role:'Cuisine'};
  const salle={id:998,first:'Aniss',last:'Belhaq',role:'Salle'};
  const span=date=>[`${date}T20:00:00+01:00`,`${date.slice(0,8)}${String(Number(date.slice(8))+1).padStart(2,'0')}T02:30:00+01:00`,date];
  assert.equal(duration(...span('2026-10-27'),kitchen),390*60000);
  assert.equal(duration(...span('2026-11-24'),kitchen),300*60000);
  assert.equal(duration(...span('2026-11-25'),kitchen),300*60000);
  assert.equal(duration(...span('2026-11-24'),salle),240*60000);
  assert.equal(duration(...span('2026-11-06'),kitchen),270*60000);
  assert.equal(duration(...span('2026-11-07'),kitchen),300*60000);
  assert.equal(duration(...span('2026-11-08'),kitchen),270*60000);
  assert.equal(duration(...span('2026-11-09'),kitchen),240*60000);
  assert.equal(duration(...span('2026-12-01'),kitchen),300*60000);
  assert.equal(duration(...span('2026-12-02'),kitchen),300*60000);
  assert.equal(duration(...span('2026-12-02'),salle),240*60000);
  assert.equal(duration(...span('2026-12-03'),kitchen),240*60000);
  assert.equal(duration(...span('2026-12-04'),kitchen),270*60000);
  assert.equal(duration(...span('2026-12-05'),kitchen),300*60000);
  assert.equal(duration(...span('2026-12-06'),kitchen),270*60000);
});

test('December 1 exception belongs only to Walid Belhaniche and Houssem Soumar',()=>{
  for(const person of [{id:433,role:'Cuisine'},{id:441,role:'Cuisine'},{first:'walid',last:'Belhaniche',role:'Cuisine'},{first:'Houssem',last:'Soumar',role:'Cuisine'}]){
    assert.equal(duration('2026-12-01T20:00:00+01:00','2026-12-02T01:30:00+01:00','2026-12-01',person),330*60000);
    assert.equal(countedDeparture('2026-12-02T01:30:00+01:00','2026-12-01',person),'2026-12-02T00:30:00.000Z');
  }
  assert.equal(duration('2026-12-01T20:00:00+01:00','2026-12-02T01:30:00+01:00','2026-12-01',{id:421,first:'Walid',last:'Brainis',role:'Salle'}),240*60000);
  assert.equal(duration('2026-12-02T20:00:00+01:00','2026-12-03T01:30:00+01:00','2026-12-02',{id:433,role:'Cuisine'}),300*60000);
});

test('monthly, range, day and displayed departure share the employee exception',()=>{
  const employee={id:441,first:'Houssem',last:'Soumar',role:'Cuisine'};
  const events=[{id:1,type:'Arrivée',timestamp:'2026-12-01T20:00:00+01:00',workDate:'2026-12-01'},{id:2,type:'Départ',timestamp:'2026-12-02T01:30:00+01:00',workDate:'2026-12-01'}];
  const original=JSON.stringify(events),report=buildEmployeeMonthReport(events,'2026-12','2026-12-02',employee);
  assert.equal(report.days[0].minutes,330);assert.equal(report.totalMinutes,330);assert.equal(report.eveningMinutes,330);
  assert.equal(buildEmployeeRangeReport(events,'2026-12-01','2026-12-02',employee).totalMinutes,330);
  assert.equal(JSON.stringify(events),original);
});

test('closing limits end on the December 31 service for both kitchen and dining room',()=>{for(const employee of [{role:'Salle'},{role:'Cuisine',id:433},{role:'Cuisine',id:441}]){assert.equal(closingLimit('2026-12-31',employee),Infinity);assert.equal(duration('2026-12-31T20:00:00+01:00','2027-01-01T03:30:00+01:00','2026-12-31',employee),450*60000);assert.equal(countedDeparture('2027-01-01T03:30:00+01:00','2026-12-31',employee),'2027-01-01T02:30:00.000Z');assert.equal(duration('2027-01-02T20:00:00+01:00','2027-01-03T04:00:00+01:00','2027-01-02',employee),480*60000);}assert.equal(duration('2026-12-30T20:00:00+01:00','2026-12-31T03:30:00+01:00','2026-12-30',{role:'Salle'}),240*60000);assert.equal(duration('2026-12-30T20:00:00+01:00','2026-12-31T03:30:00+01:00','2026-12-30',{role:'Cuisine'}),300*60000);});
test('December month and range totals combine historical limits with the uncapped New Year service',()=>{const events=[{id:1,type:'Arrivée',timestamp:'2026-12-30T20:00:00+01:00',workDate:'2026-12-30'},{id:2,type:'Départ',timestamp:'2026-12-31T03:30:00+01:00',workDate:'2026-12-30'},{id:3,type:'Arrivée',timestamp:'2026-12-31T20:00:00+01:00',workDate:'2026-12-31'},{id:4,type:'Départ',timestamp:'2027-01-01T03:30:00+01:00',workDate:'2026-12-31'}];const before=JSON.stringify(events),report=buildEmployeeMonthReport(events,'2026-12','2027-01-01',{role:'Salle'});assert.equal(report.days[29].minutes,240);assert.equal(report.days[30].minutes,450);assert.equal(report.totalMinutes,690);assert.equal(buildEmployeeRangeReport(events,'2026-12-01','2026-12-31',{role:'Salle'}).totalMinutes,690);assert.equal(report.days[30].shifts[0].end,events[3].timestamp);assert.equal(JSON.stringify(events),before);});
