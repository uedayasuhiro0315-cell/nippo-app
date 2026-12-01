// D1's REST API runs the final INSERT as one statement. The staging table
// stays private to the import and is never read by the application.
export const productionDatabaseName = "nippo-cloud-db-prod";

export function verifyImportTarget(target,expectedId) {
 if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(expectedId)||
    target?.uuid!==expectedId||target.name!==productionDatabaseName) {
  throw Error("本番用データベースの名前とUUIDが一致しません。");
 }
}

export async function applyStagedImport(query,table,{apply=false,expectedCount}={}) {
 if(!/^v18_import_[a-f0-9]{32}$/.test(table))throw Error("Invalid staging table");
 // Each staging row carries the account identity verified when the plan was made.
 const invalidOwner=`NOT EXISTS (SELECT 1 FROM v18_users u WHERE u.id=s.owner_id
  AND u.login_id=s.login_id COLLATE NOCASE AND u.display_name=s.display_name
  AND u.role=s.role AND u.active=0)`;
 const conflicting=`EXISTS (SELECT 1 FROM v18_app_items x WHERE x.owner_id=s.owner_id
  AND x.kind=s.kind AND x.item_id=s.item_id AND (x.deleted<>0 OR json(x.payload)<>json(s.payload)))`;
 const stats=`SELECT count(*) AS total,
  count(CASE WHEN ${invalidOwner} THEN 1 END) AS invalid_owner,
  count(CASE WHEN ${conflicting} THEN 1 END) AS conflicts
  FROM ${table} s`;
 const [before]=await query(stats);
 if(before.total!==expectedCount||before.invalid_owner||before.conflicts)throw Error("社員の割り当てまたは既存データが一致しません。");
 if(!apply)return before;
 await query(`INSERT INTO v18_app_items (owner_id,kind,item_id,payload,revision,deleted,updated_at)
  SELECT s.owner_id,s.kind,s.item_id,s.payload,1,0,s.updated_at FROM ${table} s
  WHERE NOT EXISTS (SELECT 1 FROM ${table} s WHERE ${invalidOwner} OR ${conflicting})
  ON CONFLICT(owner_id,kind,item_id) DO NOTHING`);
 const [after]=await query(`SELECT count(*) AS matched FROM ${table} s WHERE EXISTS (
  SELECT 1 FROM v18_app_items x WHERE x.owner_id=s.owner_id AND x.kind=s.kind
  AND x.item_id=s.item_id AND x.deleted=0 AND json(x.payload)=json(s.payload))`);
 if(after.matched!==before.total)throw Error("取り込み後の件数が一致しません。対象の利用開始を中止してください。");
 return {...before,matched:after.matched};
}
