// Fase 08, etapa 10 — descobre o que a rede do escritório bloqueia.
//
// COMO USAR: numa máquina DENTRO do escritório, abra https://appconceito.com.br,
// pressione F12 (Console), cole este arquivo inteiro e dê Enter.
//
// Por que existe: o navegador fala com DOIS servidores — a VPS, que entrega o
// HTML, e a Supabase, que faz login e guarda os dados. Se o firewall liberar
// só o primeiro, a página abre e o login trava. O sintoma ("o site está no
// ar, mas não entro") não diz qual dos dois caiu; este teste diz.
//
// Não envia nada, não usa senha, não grava nada. Só pergunta "você responde?".
(async () => {
  const REF = 'pjuqpjdjngzhxiayakfp';
  const alvos = [
    ['a VPS (o site em si)',      'https://appconceito.com.br/health'],
    ['o login (Supabase auth)',   `https://${REF}.supabase.co/auth/v1/health`],
    ['os dados (Supabase REST)',  `https://${REF}.supabase.co/rest/v1/`],
  ];

  console.log('%cDiagnóstico de rede — ' + new Date().toLocaleString('pt-BR'),
              'font-weight:bold;font-size:14px');

  let bloqueados = 0;
  for (const [nome, url] of alvos) {
    const t0 = performance.now();
    try {
      // Qualquer resposta HTTP serve, inclusive 401: prova que o pacote
      // chegou e voltou. O que interessa aqui é alcance, não permissão.
      const r = await fetch(url, { method: 'GET', cache: 'no-store' });
      const ms = Math.round(performance.now() - t0);
      console.log(`  PASSA    ${nome} — HTTP ${r.status} em ${ms} ms`);
    } catch (e) {
      const ms = Math.round(performance.now() - t0);
      bloqueados++;
      console.log(`  BLOQUEADO  ${nome} — ${e.name}: ${e.message} (${ms} ms)`);
      console.log(`             url: ${url}`);
    }
  }

  console.log('');
  if (bloqueados === 0) {
    console.log('%cTudo passa. Se o login ainda falhar, não é a rede.',
                'color:green;font-weight:bold');
  } else {
    console.log('%cO firewall do escritório precisa liberar o que está BLOQUEADO acima.',
                'color:red;font-weight:bold');
    console.log(`Regra a pedir para o TI: liberar HTTPS (443) para *.supabase.co,`);
    console.log(`ou no mínimo para ${REF}.supabase.co.`);
    console.log('Não adianta mexer no app: o navegador precisa alcançar o banco direto.');
  }
})();
