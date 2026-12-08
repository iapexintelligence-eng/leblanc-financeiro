import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase.js'
import { Link } from 'react-router-dom'
import { parcelasDoCliente, resumoReceber } from '../lib/recebimentos.js'
import ParcelasContrato from '../components/ParcelasContrato.jsx'
import { juntarArquivos } from '../lib/juntarArquivos.js'
import { brl, fmtDate, today } from '../lib/format.js'
import { registrarLog, montarDiff } from '../lib/log.js'
import Modal from '../components/Modal.jsx'
import { IcoPlus, IcoEdit, IcoSearch } from '../components/Icons.jsx'
import { extrairTexto, parseContrato } from '../lib/pdfLer.js'
import { ocrImagemAuto } from '../lib/ocr.js'

const CAMPOS = ['cliente_nome', 'vendedor', 'funcionario_id', 'valor_vendido', 'valor_promob', 'desconto_percentual', 'data_venda', 'observacoes', 'comissao_pct', 'comissao_valor', 'rt_percentual', 'rt_valor']

const novo = () => ({
  cliente_nome: '', vendedor: '', funcionario_id: '',
  valor_vendido: '', valor_promob: '', desconto_percentual: '',
  data_venda: today(), observacoes: '', contrato_path: '', contrato_nome: '',
  rt_tipo: '', rt_beneficiario: '', rt_valor: '',
  comissao_pct: '', comissao_valor: '', rt_percentual: '',
})

const RT_TIPOS = ['Indicação', 'Arquiteto parceiro', 'Catelli']

export default function Vendas() {
  const [rows, setRows] = useState(null)
  const [anexoContrato, setAnexoContrato] = useState({})
  const [vendedores, setVendedores] = useState([])
  const [busca, setBusca] = useState('')
  const [modal, setModal] = useState(null) // {form, editId, original}
  const [saving, setSaving] = useState(false)
  const [erro, setErro] = useState('')
  const [receber, setReceber] = useState(null), [contratoDaVenda, setContratoDaVenda] = useState({})
  const [lancarDe, setLancarDe] = useState(null), [avisoParcelas, setAvisoParcelas] = useState('')
  const [arquivo, setArquivo] = useState(null)
  const [enviando, setEnviando] = useState(false)
  const [lido, setLido] = useState('')

  const aplicarLido = (p) => {
    setModal((m) => m && ({ ...m, form: { ...m.form,
      cliente_nome: m.form.cliente_nome || p.cliente || '',
      valor_vendido: m.form.valor_vendido || (p.valor ?? ''),
      data_venda: p.data || m.form.data_venda,
      vendedor: m.form.vendedor || p.vendedor || '',
    } }))
    const achou = [p.cliente && 'cliente', p.valor && 'valor', p.data && 'data', p.vendedor && 'vendedor'].filter(Boolean)
    return achou
  }

  const aoAnexar = async (file) => {
    setArquivo(file || null); setLido('')
    if (!file) return
    const ehPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
    const ehImg = file.type?.startsWith('image/') || /\.(jpe?g|png|heic|webp)$/i.test(file.name)
    if (ehPdf) {
      try {
        const achou = aplicarLido(parseContrato(await extrairTexto(file)))
        setLido(achou.length ? `Li do contrato: ${achou.join(', ')}. Confira antes de salvar.` : 'Não consegui ler os dados automaticamente — preencha à mão.')
      } catch (_) { setLido('Não consegui ler o PDF — preencha à mão.') }
    } else if (ehImg) {
      setLido('Lendo a foto do contrato…')
      try {
        const linhas = await ocrImagemAuto(file, { onProgress: (pct) => setLido(`Lendo a foto do contrato… ${pct}%`) })
        const achou = aplicarLido(parseContrato(linhas.join(' ')))
        setLido(achou.length ? `Li da foto: ${achou.join(', ')}. A leitura por foto pode errar — confira tudo antes de salvar.` : 'Não consegui ler os dados da foto — preencha à mão (a foto foi anexada).')
      } catch (_) { setLido('Não consegui ler a foto — preencha à mão (a foto foi anexada).') }
    }
  }

  const carregar = async () => {
    const [v, f, cs, an, ar] = await Promise.all([
      supabase.from('vendas').select('*').order('data_venda', { ascending: false }).limit(500),
      supabase.from('funcionarios').select('id, nome_completo, tipo, ativo').eq('ativo', true).order('nome_completo'),
      supabase.schema('leblanc').from('contratos').select('id, numero, venda_id:dados_json->>venda_id').limit(5000),
      supabase.schema('leblanc').from('contrato_anexos').select('contrato_id, bucket, path, tipo, nome_arquivo, id').order('id').limit(5000),
      supabase.from('a_receber').select('id, cliente_nome, projeto_uid, valor_parcela, valor_recebido, status').limit(5000),
    ])
    // Saldo a receber por venda (só para quem vê Entradas).
    setReceber(ar.error || !(ar.data || []).length ? null : ar.data)
    setContratoDaVenda(Object.fromEntries((cs.data || []).map((c) => [Number(c.venda_id ?? String(c.numero || '').match(/^(?:HIST|CTR)-V(\d+)$/i)?.[1]), c.id]).filter(([k]) => k)))
    // Contrato subido pela jornada ou pela tela de Contratos fica em contrato_anexos, não em vendas.contrato_path.
    const vendaDe = new Map((cs.data || []).map((c) => [c.id, Number(c.venda_id ?? String(c.numero || '').match(/^(?:HIST|CTR)-V(\d+)$/i)?.[1])]))
    const mapa = {}
    for (const a of an.data || []) {
      const vid = vendaDe.get(a.contrato_id)
      if (vid && (!mapa[vid] || /assinado/.test(a.tipo))) mapa[vid] = a
    }
    setAnexoContrato(mapa)
    if (v.error) setErro(v.error.message)
    setRows(v.data || [])
    // Vendedores primeiro, depois demais funcionários ativos (todos podem ser selecionados).
    const fs = (f.data || [])
    fs.sort((a, b) => (b.tipo === 'Vendedor') - (a.tipo === 'Vendedor'))
    setVendedores(fs)
  }
  useEffect(() => { carregar() }, [])

  const abrirNovo = () => { setArquivo(null); setModal({ form: novo(), editId: null, original: null }) }
  const abrirEdit = (r) => { setArquivo(null); setModal({
    form: {
      cliente_nome: r.cliente_nome || '', vendedor: r.vendedor || '',
      funcionario_id: r.funcionario_id ?? '',
      valor_vendido: r.valor_vendido ?? '', valor_promob: r.valor_promob ?? '',
      desconto_percentual: r.desconto_percentual ?? '',
      data_venda: r.data_venda || today(), observacoes: r.observacoes || '',
      contrato_path: r.contrato_path || '', contrato_nome: r.contrato_nome || '',
      rt_tipo: r.rt_tipo || '', rt_beneficiario: r.rt_beneficiario || '', rt_valor: r.rt_valor ?? '',
      comissao_pct: r.comissao_pct ?? '', comissao_valor: r.comissao_valor ?? '', rt_percentual: r.rt_percentual ?? '',
    },
    editId: r.id, original: r,
  }) }

  const baixarContrato = async (r) => {
    const a = !r.contrato_path && anexoContrato[r.id]
    if (!r.contrato_path && !a) return
    const { data, error } = a
      ? await supabase.storage.from(a.bucket).createSignedUrl(a.path, 60)
      : await supabase.storage.from('pasta-cliente').createSignedUrl(r.contrato_path, 60)
    if (!error && data?.signedUrl) window.open(data.signedUrl, '_blank')
    else setErro('Não foi possível abrir o contrato.')
  }
  const trocarContrato = async (r, file) => {
    if (!file) return
    setErro('')
    const safe = file.name.replace(/[^\w.\-]/g, '_')
    const path = `vendas/${r.id}/${Date.now()}_${safe}`
    const up = await supabase.storage.from('pasta-cliente').upload(path, file, { upsert: false })
    if (up.error) { setErro('Contrato não subiu: ' + up.error.message); return }
    const { error } = await supabase.from('vendas').update({ contrato_path: path, contrato_nome: file.name }).eq('id', r.id)
    if (error) { setErro(error.message); return }
    carregar()
  }
  const setF = (k, v) => setModal((m) => ({ ...m, form: { ...m.form, [k]: v } }))

  const r2 = (x) => Math.round(x * 100) / 100
  const setPromob = (v) => setModal((m) => {
    const promob = Number(v) || 0, vend = Number(m.form.valor_vendido) || 0
    const desc = promob > 0 && vend > 0 ? String(r2((1 - vend / promob) * 100)) : m.form.desconto_percentual
    return { ...m, form: { ...m.form, valor_promob: v, desconto_percentual: desc } }
  })
  const setVendido = (v) => setModal((m) => {
    const promob = Number(m.form.valor_promob) || 0, vend = Number(v)
    const desc = promob > 0 && v !== '' && !isNaN(vend) ? String(r2((1 - vend / promob) * 100)) : m.form.desconto_percentual
    return { ...m, form: { ...m.form, valor_vendido: v, desconto_percentual: desc, ...recalcComRt(m.form, v) } }
  })
  // recalcula comissão e RT (quando têm %) a partir de um valor vendido
  const recalcComRt = (form, vendStr) => {
    const vend = Number(vendStr) || 0
    const out = {}
    if (form.comissao_pct !== '' && !isNaN(Number(form.comissao_pct))) out.comissao_valor = String(r2(vend * Number(form.comissao_pct) / 100))
    if (form.rt_percentual !== '' && !isNaN(Number(form.rt_percentual))) out.rt_valor = String(r2(vend * Number(form.rt_percentual) / 100))
    return out
  }
  const setDesconto = (v) => setModal((m) => {
    const promob = Number(m.form.valor_promob) || 0, d = Number(v)
    const vend = promob > 0 && v !== '' && !isNaN(d) ? String(r2(promob * (1 - d / 100))) : m.form.valor_vendido
    return { ...m, form: { ...m.form, desconto_percentual: v, valor_vendido: vend, ...recalcComRt(m.form, vend) } }
  })
  const setComissaoPct = (v) => setModal((m) => {
    const vend = Number(m.form.valor_vendido) || 0
    const val = v !== '' && !isNaN(Number(v)) ? String(r2(vend * Number(v) / 100)) : m.form.comissao_valor
    return { ...m, form: { ...m.form, comissao_pct: v, comissao_valor: val } }
  })
  const setRtPct = (v) => setModal((m) => {
    const vend = Number(m.form.valor_vendido) || 0
    const val = v !== '' && !isNaN(Number(v)) ? String(r2(vend * Number(v) / 100)) : m.form.rt_valor
    return { ...m, form: { ...m.form, rt_percentual: v, rt_valor: val } }
  })

  // Ao escolher o vendedor no select, grava o nome (texto) e o funcionario_id juntos.
  const escolherVendedor = (id) => {
    const f = vendedores.find((x) => String(x.id) === String(id))
    setModal((m) => ({ ...m, form: { ...m.form, funcionario_id: id || '', vendedor: f ? f.nome_completo : '' } }))
  }

  const salvar = async () => {
    setErro('')
    const f = modal.form
    if (!f.cliente_nome.trim()) { setErro('Informe o nome do cliente.'); return }
    setSaving(true)
    const payload = {
      cliente_nome: f.cliente_nome.trim(),
      vendedor: f.vendedor || null,
      funcionario_id: f.funcionario_id ? Number(f.funcionario_id) : null,
      valor_vendido: f.valor_vendido === '' ? null : Number(f.valor_vendido),
      valor_promob: f.valor_promob === '' ? null : Number(f.valor_promob),
      desconto_percentual: f.desconto_percentual === '' ? null : Number(f.desconto_percentual),
      data_venda: f.data_venda || today(),
      observacoes: f.observacoes || null,
      contrato_path: f.contrato_path || null,
      contrato_nome: f.contrato_nome || null,
      rt_tipo: f.rt_tipo || null,
      rt_beneficiario: f.rt_beneficiario || null,
      rt_valor: f.rt_valor === '' ? null : Number(f.rt_valor),
      rt_percentual: f.rt_percentual === '' ? null : Number(f.rt_percentual),
      comissao_pct: f.comissao_pct === '' ? null : Number(f.comissao_pct),
      comissao_valor: f.comissao_valor === '' ? null : Number(f.comissao_valor),
    }
    let error, novoId
    if (modal.editId) {
      ({ error } = await supabase.from('vendas').update(payload).eq('id', modal.editId))
      novoId = modal.editId
      if (!error) {
        const diff = montarDiff(modal.original, payload, CAMPOS)
        await registrarLog({ tabela: 'vendas', registroId: modal.editId, acao: 'edicao', diff, descricao: `Edição da venda de ${payload.cliente_nome}` })
      }
    } else {
      const ins = await supabase.from('vendas').insert(payload).select('id').single()
      error = ins.error; novoId = ins.data?.id
      if (!error && novoId) await registrarLog({ tabela: 'vendas', registroId: novoId, acao: 'criacao', descricao: `Nova venda de ${payload.cliente_nome}` })
    }
    if (!error && arquivo && novoId) {
      setEnviando(true)
      const safe = arquivo.name.replace(/[^\w.\-]/g, '_')
      const path = `vendas/${novoId}/${Date.now()}_${safe}`
      const up = await supabase.storage.from('pasta-cliente').upload(path, arquivo, { upsert: false })
      if (!up.error) await supabase.from('vendas').update({ contrato_path: path, contrato_nome: arquivo.name }).eq('id', novoId)
      else setErro('Venda salva, mas o contrato não subiu: ' + up.error.message)
      setEnviando(false)
    }
    setSaving(false)
    if (error) { setErro(error.message); return }
    setArquivo(null); setModal(null); carregar()
  }

  const lista = (rows || []).filter((r) =>
    !busca || (r.cliente_nome || '').toLowerCase().includes(busca.toLowerCase()) ||
    (r.vendedor || '').toLowerCase().includes(busca.toLowerCase()))

  return (
    <>
      {lancarDe && <ParcelasContrato {...lancarDe} onClose={() => setLancarDe(null)}
        onFeito={(n) => { setLancarDe(null); setAvisoParcelas(`${n} parcela(s) lançadas. Agora é só dar baixa no que o cliente já pagou (ex.: a entrada) em Entradas → Recebimentos → Receber.`); carregar() }} />}
      {avisoParcelas && <div role="status" style={{ marginBottom: 12, padding: '10px 12px', borderRadius: 10, background: 'var(--paper)', color: 'var(--ok)' }}>{avisoParcelas} <Link to="/recebiveis">Abrir Recebimentos</Link></div>}
      <div className="section-head">
        <div className="tools">
          <div className="search">
            <IcoSearch />
            <input className="input" placeholder="Buscar por cliente ou vendedor" value={busca} onChange={(e) => setBusca(e.target.value)} />
          </div>
        </div>
        <button className="btn" onClick={abrirNovo}><IcoPlus /> Nova venda</button>
      </div>

      {erro && <div className="login-err" style={{ marginBottom: 14 }}>{erro}</div>}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Cliente</th><th>Vendedor</th><th className="num">Valor vendido</th>{receber && <th className="num">A receber</th>}
              <th className="num">Desc.</th><th className="num">Comissão</th><th>Data</th><th>Contrato</th><th></th>
            </tr>
          </thead>
          <tbody>
            {rows === null && <tr><td colSpan={receber ? 9 : 8} className="empty">Carregando…</td></tr>}
            {rows && lista.length === 0 && <tr><td colSpan={receber ? 9 : 8} className="empty">Nenhuma venda encontrada.</td></tr>}
            {lista.map((r) => (
              <tr key={r.id}>
                <td>{r.cliente_nome}</td>
                <td>{r.vendedor ? <span className="badge neutral">{r.vendedor}</span> : <span className="faint">— sem vendedor —</span>}</td>
                <td className="num">{r.valor_vendido ? brl(r.valor_vendido) : '—'}</td>
                {receber && (() => {
                  const ps = parcelasDoCliente(receber, { nome: r.cliente_nome, projeto: r.projeto_uid })
                  const res = resumoReceber(ps, r.valor_vendido)
                  const cid = contratoDaVenda[r.id]
                  // Sem parcelas: o botão já abre o lançamento (com ou sem contrato registrado).
                  if (!ps.length) return <td className="num"><button type="button" className="btn ghost sm" title="Lançar o que o cliente vai pagar, para dar baixa em Entradas" onClick={() => setLancarDe(cid ? { contratoId: cid } : { venda: r })}>sem parcelas · lançar</button></td>
                  const cel = res.aReceber > 0 ? <b style={{ color: 'var(--danger)' }}>{brl(res.aReceber)}</b> : <span className="badge ok">Quitado</span>
                  return <td className="num">{cid ? <Link to={'/aditivos?contrato=' + encodeURIComponent(cid)} title="Ver o financeiro do contrato">{cel}</Link> : <Link to={'/recebiveis?busca=' + encodeURIComponent(r.cliente_nome)} title="Abrir em Entradas para dar baixa">{cel}</Link>}</td>
                })()}
                <td className="num muted">{r.desconto_percentual ? r.desconto_percentual + '%' : '—'}</td>
                <td className="num">{r.comissao_valor ? <span title={r.comissao_pct ? r.comissao_pct + '%' : ''}>{brl(r.comissao_valor)}</span> : <span className="faint">—</span>}</td>
                <td className="muted">{fmtDate(r.data_venda)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {(r.contrato_path || anexoContrato[r.id]) && <button className="btn ghost sm" onClick={() => baixarContrato(r)}>Ver</button>}
                  <label className="btn ghost sm" style={{ marginLeft: r.contrato_path ? 4 : 0, cursor: 'pointer' }}>
                    {r.contrato_path ? 'Trocar' : 'Anexar'}
                    <input type="file" multiple accept=".pdf,image/*" style={{ display: 'none' }} onChange={async (e) => { const fl = [...e.target.files]; e.target.value = ''; try { trocarContrato(r, await juntarArquivos(fl)) } catch (err) { setErro(err.message) } }} />
                  </label>
                </td>
                <td className="right"><button className="icon-btn" onClick={() => abrirEdit(r)} title="Editar / corrigir"><IcoEdit /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {modal && (
        <Modal
          title={modal.editId ? 'Editar venda' : 'Nova venda'}
          onClose={() => setModal(null)}
          footer={<>
            <button className="btn ghost" onClick={() => setModal(null)}>Cancelar</button>
            <button className="btn" onClick={salvar} disabled={saving}>{saving ? 'Salvando…' : 'Salvar'}</button>
          </>}
        >
          {erro && <div className="login-err" style={{ marginBottom: 14 }}>{erro}</div>}
          <div className="field">
            <label>Cliente *</label>
            <input className="input" value={modal.form.cliente_nome} onChange={(e) => setF('cliente_nome', e.target.value)} />
          </div>
          <div className="row-2">
            <div className="field">
              <label>Vendedor</label>
              <select className="input" value={modal.form.funcionario_id || ''} onChange={(e) => escolherVendedor(e.target.value)}>
                <option value="">— selecione —</option>
                {vendedores.map((v) => (
                  <option key={v.id} value={v.id}>{v.nome_completo}{v.tipo && v.tipo !== 'Vendedor' ? ` (${v.tipo})` : ''}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Data do contrato (data da venda)</label>
              <input className="input" type="date" value={modal.form.data_venda} onChange={(e) => setF('data_venda', e.target.value)} />
            </div>
          </div>
          <div className="row-3">
            <div className="field"><label>Valor Promob (fábrica)</label>
              <input className="input" type="number" step="0.01" value={modal.form.valor_promob} onChange={(e) => setPromob(e.target.value)} /></div>
            <div className="field"><label>Valor vendido</label>
              <input className="input" type="number" step="0.01" value={modal.form.valor_vendido} onChange={(e) => setVendido(e.target.value)} /></div>
            <div className="field"><label>Desconto %</label>
              <input className="input" type="number" step="0.01" value={modal.form.desconto_percentual} onChange={(e) => setDesconto(e.target.value)} /></div>
          </div>
          <div className="sub" style={{ marginTop: -6 }}>Informe o Promob e o Vendido → calcula o desconto. Ou informe o desconto → calcula o vendido.</div>

          <div style={{ borderTop: '1px solid var(--line)', margin: '14px 0 10px' }} />
          <div className="row-2">
            <div className="field"><label>Comissão do vendedor (%)</label>
              <input className="input" type="number" step="0.01" value={modal.form.comissao_pct} onChange={(e) => setComissaoPct(e.target.value)} placeholder="ex.: 3" /></div>
            <div className="field"><label>Valor da comissão (R$)</label>
              <input className="input" type="number" step="0.01" value={modal.form.comissao_valor} onChange={(e) => setF('comissao_valor', e.target.value)} /></div>
          </div>
          <div className="sub" style={{ marginTop: -6 }}>A % é sobre o valor vendido. Esse valor é o que a Léia paga de comissão desse vendedor{modal.form.comissao_valor ? <> — <b>{brl(Number(modal.form.comissao_valor) || 0)}</b> para {modal.form.vendedor || 'o vendedor'}</> : ''}.</div>

          <div className="row-3" style={{ marginTop: 4 }}>
            <div className="field"><label>RT para (marketing / indicação)</label>
              <select className="input" value={modal.form.rt_tipo} onChange={(e) => setF('rt_tipo', e.target.value)}>
                <option value="">— sem RT —</option>
                {RT_TIPOS.map((t) => <option key={t} value={t}>{t}</option>)}
              </select></div>
            <div className="field"><label>Beneficiário do RT (nome)</label><input className="input" value={modal.form.rt_beneficiario} onChange={(e) => setF('rt_beneficiario', e.target.value)} placeholder="quem recebe o RT" /></div>
            <div className="field"><label>RT %</label><input className="input" type="number" step="0.01" value={modal.form.rt_percentual} onChange={(e) => setRtPct(e.target.value)} placeholder="ex.: 5" /></div>
          </div>
          <div className="row-2">
            <div className="field"><label>Valor do RT (R$)</label><input className="input" type="number" step="0.01" value={modal.form.rt_valor} onChange={(e) => setF('rt_valor', e.target.value)} /></div>
            <div className="field" style={{ display: 'flex', alignItems: 'flex-end' }}><div className="sub">Digite a % do RT → calcula o valor. Ou preencha o valor direto (indicação com valor fixo).</div></div>
          </div>
          <div className="field">
            <label>Contrato vendido (anexar PDF/imagem)</label>
            <input className="input" type="file" multiple accept=".pdf,image/*" onChange={async (e) => { const fl = [...e.target.files]; try { aoAnexar(await juntarArquivos(fl)) } catch (err) { setErro(err.message) } }} />
            <div className="faint" style={{ fontSize: 12, marginTop: 4 }}>Contrato em várias fotos? Escolha todas de uma vez: viram um PDF só.</div>
            {modal.form.contrato_nome && !arquivo && <div className="sub" style={{ marginTop: 4 }}>Anexado: {modal.form.contrato_nome} — escolha um novo arquivo para substituir.</div>}
            {lido && <div className="badge ok" style={{ display: 'inline-block', marginTop: 6 }}>{lido}</div>}
            <div className="sub" style={{ marginTop: 4 }}>Se for um PDF de contrato Le Blanc, tento preencher cliente, valor e data automaticamente. A venda é lançada com a <b>data do contrato</b>.</div>
          </div>
          <div className="field">
            <label>Observações</label>
            <textarea className="input" value={modal.form.observacoes} onChange={(e) => setF('observacoes', e.target.value)} />
          </div>
          {vendedores.length === 0 && (
            <div className="sub" style={{ color: 'var(--warn)' }}>Nenhum funcionário ativo cadastrado ainda — cadastre em <b>Funcionários</b> para preencher a lista de vendedores.</div>
          )}
        </Modal>
      )}
    </>
  )
}
