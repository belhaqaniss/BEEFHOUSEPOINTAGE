import {buildEmployeeMonthReport} from './employee-hours.js';

export function monthlySnapshot(db,month,today){
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw Object.assign(Error('Mois invalide'),{status:400});
  const dayCount=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).getUTCDate();
  const first=`${month}-01`,last=`${month}-${dayCount}`;
  db.exec('BEGIN');
  try{
    // Archived employees with hours remain in historical totals, but not in planning or clock-in lists.
    const staff=db.prepare(`SELECT id,first_name AS first,last_name AS last,role,color,active FROM employees e
      WHERE active=1 OR EXISTS(SELECT 1 FROM attendance a WHERE a.employee_id=e.id AND a.work_date BETWEEN ? AND ?)
      ORDER BY first_name,last_name`).all(first,last);
    const events=db.prepare('SELECT id,employee_id AS employeeId,type,timestamp,work_date AS workDate FROM attendance WHERE work_date BETWEEN ? AND ? ORDER BY employee_id,work_date,timestamp,id').all(first,last);
    const byEmployee=new Map();for(const event of events){if(!byEmployee.has(event.employeeId))byEmployee.set(event.employeeId,[]);byEmployee.get(event.employeeId).push(event);}
    const employees=[],rows=[];
    for(const employee of staff){
      const report=buildEmployeeMonthReport(byEmployee.get(employee.id)||[],month,today,employee);
      employees.push({...employee,morningMinutes:report.morningMinutes,eveningMinutes:report.eveningMinutes,totalMinutes:report.totalMinutes,days:report.completedDays,shifts:report.completedShifts});
      rows.push({name:`${employee.first} ${employee.last}`,kitchen:employee.role.toLocaleLowerCase('fr').includes('cuisine'),total:report.totalMinutes,
        days:Array.from({length:31},(_,index)=>{const day=report.days[index];return day?{minutes:day.minutes,open:day.shifts.some(shift=>!shift.end)}:{minutes:null,open:false};})});
    }
    const morningMinutes=employees.reduce((sum,e)=>sum+e.morningMinutes,0),eveningMinutes=employees.reduce((sum,e)=>sum+e.eveningMinutes,0),totalMinutes=morningMinutes+eveningMinutes;
    db.exec('COMMIT');
    return {report:{month,employees,morningMinutes,eveningMinutes,totalMinutes},grid:{month,dayCount,rows,total:totalMinutes},through:today};
  }catch(error){db.exec('ROLLBACK');throw error;}
}
