import { Component, inject, Input, Output, EventEmitter, ChangeDetectorRef } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import {firstValueFrom} from 'rxjs';
import { AuthService } from '../core/auth.service';
import { environment } from '../../environments/environment';

@Component({selector:'app-operations',imports:[FormsModule,CommonModule],templateUrl:'./operations.html',styleUrl:'./operations.css'})
export class Operations {
 @Input() group:any; @Input() wallet:any; @Input() goal:any; @Input() invites=false;
 @Output() changed=new EventEmitter<void>();
 page=inject(ActivatedRoute).snapshot?.routeConfig?.path;
 http=inject(HttpClient); cd=inject(ChangeDetectorRef);
 readonly auth=inject(AuthService);
 readonly roles=['USUARIO','AUDITOR','ADMINISTRADOR'] as const;
 get isAuditor(){return Boolean(this.auth.isAuditor?.())}
 items:any[]=[]; data:any={}; panel:any; members:any[]=[]; accounts:any[]=[];
 message=''; busy=false; edit=false; pending=false; query=''; month=new Date().toLocaleDateString('sv-SE').slice(0,7); account='';
 name=''; target=''; date=''; email=''; resource='CARTERA'; type='INGRESO'; amount=''; description=''; origin=''; destination=''; pageNo=1;
 get path(){return 'grupos/'+this.group?.grupo.id}
 get filters(){return '?mes='+this.month+'&cartera='+this.account}
 get visible(){return this.items.filter(x=>!this.pending||!x.leido)}
 get wallets(){return this.group.recursos.filter((r:any)=>r.tipo==='CARTERA')}
 get targets(){return this.group.recursos.filter((r:any)=>r.tipo===(this.type==='GASTO'?'PRESUPUESTO':'META'))}
 ngOnInit(){const obj=this.group?.grupo||this.wallet||this.goal;if(obj){this.name=obj.nombre;this.target=obj.objetivo;this.date=obj.fecha_objetivo||'';return}this.load()}
 async load(){
 this.busy=true;this.message='';
 const get=async(url:string)=>firstValueFrom(this.http.get<any>(`${environment.apiBaseUrl}/${url}`));
 try{
 if(this.invites)this.items=(await get('finanzas/invitaciones')).data;
 if(this.page==='avisos'){this.data=(await get('finanzas/avisos')).data;this.items=this.data.items}
 if(this.page==='reportes'){
 this.panel=(await get('finanzas/panel?mes='+this.month)).data;
 this.items=(await get('finanzas/historial'+this.filters)).data;
 }
 if(this.page==='admin'){
 this.data=await get('usuarios?page='+this.pageNo+'&q='+encodeURIComponent(this.query));
 this.items=this.data.data;this.panel=(await get('reportes/web/dashboard-admin')).data;
 }
 }catch(e:any){this.message=e.error?.message||'No se pudieron cargar los datos.'}
 finally{this.busy=false;this.cd.markForCheck()}
 }
 async send(path:string,body:any,method='PATCH',ask=false){
 if(this.auth.isAuditor?.()){this.message='Modo Auditor: cuenta de solo lectura.';this.cd.markForCheck();return;}
 if(this.busy||ask&&!confirm('¿Confirmas esta operación?'))return;
 this.busy=true;this.message='';
 try{
 await firstValueFrom(this.http.request(method,`${environment.apiBaseUrl}/${path.startsWith('usuarios/')?'':'finanzas/'}${path}`,{body,headers:{'Idempotency-Key':crypto.randomUUID()}}));
 this.edit=false;
 if(this.wallet||this.goal||this.group||this.invites)this.changed.emit();
 if(!this.group&&!this.goal&&!this.wallet)await this.load();
 }catch(e:any){this.message=e.error?.message||'Comprueba el resultado antes de reintentar.'}
 finally{this.busy=false;this.cd.markForCheck()}
 }
 async cambiarRol(u:any,event:Event){
 if(this.auth.isAuditor?.())return;
 const select=event.target as HTMLSelectElement;
 const rol=select.value;
 if(!rol||rol===u.rol)return;
 if(this.busy||!confirm(`¿Asignar rol ${rol} a ${u.nombre||u.correo}?`)){select.value=u.rol;return;}
 await this.send('usuarios/'+u.id,{rol},'PUT',false);
 }
 save(){this.send(this.group?this.path:this.goal?'metas/'+this.goal.id:'carteras/'+this.wallet.id,{accion:'EDITAR',nombre:this.name,objetivo:this.target,fecha_objetivo:this.date||null})}
 respond(id:number,estado:string){this.send('invitaciones/'+id,{estado},'PATCH',true)}
 operate(){this.send(this.path+'/operaciones',{tipo:this.type,cartera_id:this.origin,recurso_id:this.type==='INGRESO'?null:this.destination||null,monto:this.amount,descripcion:this.description,idempotencia:crypto.randomUUID()},'POST',true)}
 async download(format:string){
 try{const file=await firstValueFrom(this.http.get(`${environment.apiBaseUrl}/finanzas/exportar${this.filters}&formato=${format}`,{responseType:'blob'}));
 const link=document.createElement('a');link.href=URL.createObjectURL(file);link.download='movimientos-'+this.month+'.'+format;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),5000)}
 catch{this.message='No se pudo exportar.';this.cd.markForCheck()}
 }
}
