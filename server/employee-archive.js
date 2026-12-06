export function setEmployeeArchived(db,id,archived){
  if(!Number.isSafeInteger(id)||id<=0)throw Object.assign(Error('Employé invalide'),{status:400});
  const employee=db.prepare('SELECT id,first_name AS first,last_name AS last,active FROM employees WHERE id=?').get(id);
  if(!employee)throw Object.assign(Error('Employé introuvable'),{status:404});
  db.exec('BEGIN IMMEDIATE');
  try{
    db.prepare('UPDATE employees SET active=? WHERE id=?').run(archived?0:1,id);
    if(archived)db.prepare('DELETE FROM employee_sessions WHERE employee_id=?').run(id);
    db.exec('COMMIT');return {...employee,active:archived?0:1};
  }catch(error){db.exec('ROLLBACK');throw error;}
}
