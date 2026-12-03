// mysql2 does not interpret the mysql CLI's DELIMITER command.
// Keep stored trigger bodies together while preserving the source SQL verbatim.
export function splitSql(sql) {
  const statements=[];
  let delimiter=';',buffer='';
  for(const line of sql.split(/\r?\n/)) {
    const trimmed=line.trim();
    const change=/^DELIMITER\s+(\S+)$/i.exec(trimmed);
    if(change){delimiter=change[1];continue;}
    if(trimmed.startsWith('--')&&!buffer.trim())continue;
    buffer+=line+'\n';
    if(trimmed.endsWith(delimiter)) {
      const statement=buffer.trim().slice(0,-delimiter.length).trim();
      if(statement)statements.push(statement);
      buffer='';
    }
  }
  if(buffer.trim())statements.push(buffer.trim());
  return statements;
}
