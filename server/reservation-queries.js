export const insertBooking="INSERT INTO bookings(id,date,time,guests,name,email,phone,note,status,created_at,ip_hash,notification)\n    SELECT ?,?,?,?,?,?,?,?,CASE WHEN (SELECT json_type(value,'$.instantBooking') FROM settings WHERE id=1)='true' THEN 'confirmed' ELSE 'pending' END,?,?,'not_configured'\n    WHERE (SELECT COALESCE(SUM(guests),0) FROM bookings WHERE date=? AND time=? AND status IN ('pending','confirmed'))+?<=?\n    AND (SELECT COUNT(*) FROM bookings WHERE ip_hash=? AND created_at>?)<5\n    AND NOT EXISTS(SELECT 1 FROM bookings WHERE email=? AND date=? AND time=? AND status IN ('pending','confirmed'))\n    AND EXISTS(SELECT 1 FROM settings WHERE id=1 AND value=?)";

const activeRange="FROM bookings WHERE date BETWEEN date(?,'-1 day') AND date(?,'+1 day') AND status IN ('pending','confirmed')";
export const inventorySnapshot=`SELECT COALESCE(group_concat(id,','),'') AS snapshot,json_group_array(json_object('id',id,'date',date,'time',time,'guests',guests,'tableKey',table_key,'duration',duration_minutes)) AS bookings FROM (SELECT * ${activeRange} ORDER BY id)`;
export const insertTableBooking=`INSERT INTO bookings(id,date,time,guests,name,email,phone,note,status,created_at,ip_hash,notification,table_key,duration_minutes,event_name)
 SELECT ?,?,?,?,?,?,?,?,CASE WHEN (SELECT json_type(value,'$.instantBooking') FROM settings WHERE id=1)='true' THEN 'confirmed' ELSE 'pending' END,?,?,'not_configured',?,?,?
 WHERE (SELECT COALESCE(group_concat(id,','),'') FROM (SELECT id ${activeRange} ORDER BY id))=?
 AND (SELECT COUNT(*) FROM bookings WHERE ip_hash=? AND created_at>?)<5
 AND NOT EXISTS(SELECT 1 FROM bookings WHERE email=? AND date=? AND time=? AND status IN ('pending','confirmed'))
 AND EXISTS(SELECT 1 FROM settings WHERE id=1 AND value=?)`;
export const dashboardBookings='SELECT id,date,time,guests,name,email,phone,note,status,created_at,notification,table_key,duration_minutes,event_name,table_numbers FROM bookings ORDER BY date DESC,time DESC LIMIT 1000';
export const dashboardBookingsForDay='SELECT id,date,time,guests,name,email,phone,note,status,created_at,notification,table_key,duration_minutes,event_name,table_numbers FROM bookings WHERE date=? ORDER BY time ASC,created_at ASC,id ASC';
export const insertManualBooking=`INSERT INTO bookings(id,date,time,guests,name,email,phone,note,status,created_at,ip_hash,notification,table_key,duration_minutes,event_name)
 SELECT ?,?,?,?,?,?,?,?,'confirmed',?,'manual','not_requested',?,?,?
 WHERE (SELECT COALESCE(group_concat(id,','),'') FROM (SELECT id ${activeRange} ORDER BY id))=?
 AND (?=1 OR (SELECT COALESCE(SUM(guests),0) FROM bookings WHERE date=? AND time=? AND status IN ('pending','confirmed'))+?<=?)
 AND NOT EXISTS(SELECT 1 FROM bookings WHERE id=?)
 AND NOT EXISTS(SELECT 1 FROM bookings WHERE date=? AND time=? AND name=? AND phone=? AND status IN ('pending','confirmed'))
 AND EXISTS(SELECT 1 FROM settings WHERE id=1 AND value=?)`;
