import { useState, useEffect, useRef } from 'react';
import { useToast } from '@/hooks/use-toast';
import DOMPurify from 'dompurify';
import { marked } from 'marked';

interface TableOfContentsItem {
  id: string;
  title: string;
  level: number;
  children?: TableOfContentsItem[];
}

interface ResearchReport {
  title: string;
  executive_summary: string;
  toc: string[];
  introduction: string;
  sections: {
    title: string;
    content: string;
    subsections?: {
      title: string;
      content: string;
    }[];
  }[];
  conclusion: string;
  references: string[];
  generated_date?: string;
}

interface ReportSectionProps {
  report: ResearchReport;
  onNewReport: () => void;
}

export default function ReportSection({ report, onNewReport }: ReportSectionProps) {
  const [showToc, setShowToc] = useState(true);
  const [tableOfContents, setTableOfContents] = useState<TableOfContentsItem[]>([]);
  const reportContentRef = useRef<HTMLDivElement>(null);
  const { toast } = useToast();

  // Generate table of contents from report sections
  useEffect(() => {
    const toc: TableOfContentsItem[] = [];
    
    // Add executive summary
    toc.push({
      id: 'executive-summary',
      title: 'Executive Summary',
      level: 1
    });

    // Add introduction
    toc.push({
      id: 'introduction',
      title: 'Introduction',
      level: 1
    });

    // Add sections
    report.sections.forEach((section, idx) => {
      const sectionId = `section-${idx + 1}`;
      const sectionItem: TableOfContentsItem = {
        id: sectionId,
        title: section.title,
        level: 1,
        children: []
      };

      // Add subsections if they exist
      if (section.subsections) {
        section.subsections.forEach((subsection, subIdx) => {
          sectionItem.children!.push({
            id: `${sectionId}-${subIdx + 1}`,
            title: subsection.title,
            level: 2
          });
        });
      }

      toc.push(sectionItem);
    });

    // Add conclusion
    toc.push({
      id: 'conclusion',
      title: 'Conclusion',
      level: 1
    });

    // Add references
    toc.push({
      id: 'references',
      title: 'References',
      level: 1
    });

    setTableOfContents(toc);
  }, [report]);

  const toggleToc = () => {
    setShowToc(!showToc);
  };

  const scrollToSection = (id: string) => {
    const element = document.getElementById(id);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const formatDate = () => {
    return report.generated_date || new Date().toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  };

  const handlePrint = () => {
    window.print();
  };

  const handleDownload = () => {
    try {
      // Create a blob with the report content
      const reportHtml = reportContentRef.current?.innerHTML || '';
      const blob = new Blob([
        `<!DOCTYPE html>
        <html>
        <head>
          <title>${report.title}</title>
          <meta charset="utf-8">
          <style>
            body { font-family: Arial, sans-serif; line-height: 1.6; max-width: 800px; margin: 0 auto; padding: 20px; }
            h1 { text-align: center; color: #5D5CDE; }
            h2 { color: #333; margin-top: 1.5em; }
            h3 { color: #555; }
            .date { text-align: center; font-style: italic; color: #666; margin-bottom: 2em; }
            .references { margin-top: 2em; }
            .references ol { padding-left: 2em; }
          </style>
        </head>
        <body>
          <h1>${report.title}</h1>
          <p class="date">Generated: ${formatDate()}</p>
          ${reportHtml}
        </body>
        </html>`
      ], { type: 'text/html' });
      
      // Create a download link
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${report.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}_report.html`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      
      toast({
        title: 'Report Downloaded',
        description: 'Your research report has been downloaded successfully.',
      });
    } catch (error) {
      console.error('Download error:', error);
      toast({
        title: 'Download Failed',
        description: 'There was a problem downloading your report.',
        variant: 'destructive',
      });
    }
  };

  // Convert markdown to HTML and sanitize
  const renderMarkdown = (content: string) => {
    const html = marked(content);
    return DOMPurify.sanitize(html);
  };

  return (
    <section id="reportSection" className="bg-neutral-900 p-4">
      <div className="bg-neutral-800 rounded-lg shadow-md p-6 mb-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <h2 className="text-xl font-semibold text-white">Research Report</h2>
          <div className="flex items-center space-x-2">
            <button 
              onClick={handleDownload}
              className="flex items-center px-3 py-1.5 text-sm rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 transition-colors"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 mr-1.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              <span>Download</span>
            </button>
            <button 
              onClick={handlePrint}
              className="flex items-center px-3 py-1.5 text-sm rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 transition-colors"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 mr-1.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
              </svg>
              <span>Print</span>
            </button>
            <button 
              onClick={toggleToc}
              className="flex items-center px-3 py-1.5 text-sm rounded bg-neutral-700 hover:bg-neutral-600 text-white transition-colors"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 mr-1.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h7" />
              </svg>
              <span>Contents</span>
            </button>
          </div>
        </div>
        
        {showToc && (
          <div className="mb-6 p-5 bg-neutral-900 rounded-lg border border-neutral-800">
            <h3 className="text-lg font-medium text-white mb-4">Table of Contents</h3>
            <div className="space-y-3 text-neutral-300">
              {tableOfContents.map((item, index) => (
                <div key={item.id} className="group">
                  <div className="flex items-center">
                    <span className="w-6 text-neutral-500 font-medium text-sm">{index + 1}.</span>
                    <button 
                      onClick={() => scrollToSection(item.id)}
                      className="text-neutral-200 hover:text-white transition-colors text-left font-medium"
                    >
                      {item.title}
                    </button>
                  </div>
                  
                  {item.children && item.children.length > 0 && (
                    <div className="mt-2 ml-6 space-y-2">
                      {item.children.map((child, childIndex) => (
                        <div key={child.id} className="flex items-center">
                          <span className="w-8 text-neutral-500 font-medium text-sm">{index + 1}.{childIndex + 1}</span>
                          <button 
                            onClick={() => scrollToSection(child.id)}
                            className="text-neutral-400 hover:text-white transition-colors text-left"
                          >
                            {child.title}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
        
        <div id="reportHeader" className="mb-8 text-center">
          <h1 className="text-2xl font-bold text-primary-700 dark:text-primary-300 mb-2">{report.title}</h1>
          <p className="text-neutral-600 dark:text-neutral-400 italic mb-1">Generated: {formatDate()}</p>
          <div className="w-20 h-1 bg-primary-300 dark:bg-primary-700 mx-auto my-4"></div>
        </div>
        
        <div id="reportContent" ref={reportContentRef} className="prose prose-neutral dark:prose-invert max-w-none">
          <section>
            <h2 id="executive-summary" className="text-xl font-semibold text-neutral-800 dark:text-white mb-4">Executive Summary</h2>
            <div dangerouslySetInnerHTML={{ __html: renderMarkdown(report.executive_summary) }}></div>
          </section>
          
          <section>
            <h2 id="introduction" className="text-xl font-semibold text-neutral-800 dark:text-white mt-8 mb-4">Introduction</h2>
            <div dangerouslySetInnerHTML={{ __html: renderMarkdown(report.introduction) }}></div>
          </section>
          
          {report.sections.map((section, idx) => (
            <section key={idx}>
              <h2 id={`section-${idx + 1}`} className="text-xl font-semibold text-neutral-800 dark:text-white mt-8 mb-4">{idx + 1}. {section.title}</h2>
              <div dangerouslySetInnerHTML={{ __html: renderMarkdown(section.content) }}></div>
              
              {section.subsections && section.subsections.map((subsection, subIdx) => (
                <div key={subIdx}>
                  <h3 id={`section-${idx + 1}-${subIdx + 1}`} className="text-lg font-medium text-neutral-800 dark:text-white mt-6 mb-3">{idx + 1}.{subIdx + 1} {subsection.title}</h3>
                  <div dangerouslySetInnerHTML={{ __html: renderMarkdown(subsection.content) }}></div>
                </div>
              ))}
            </section>
          ))}
          
          <section>
            <h2 id="conclusion" className="text-xl font-semibold text-neutral-800 dark:text-white mt-8 mb-4">Conclusion</h2>
            <div dangerouslySetInnerHTML={{ __html: renderMarkdown(report.conclusion) }}></div>
          </section>
          
          <section>
            <h2 id="references" className="text-xl font-semibold text-neutral-800 dark:text-white mt-8 mb-4">References</h2>
            <ol className="list-decimal pl-5 space-y-2">
              {report.references.map((reference, idx) => (
                <li key={idx} id={`ref${idx + 1}`} dangerouslySetInnerHTML={{ __html: renderMarkdown(reference) }}></li>
              ))}
            </ol>
          </section>
        </div>
      </div>
      
      <div className="bg-neutral-800 rounded-lg p-5 flex items-start border border-neutral-700">
        <div className="flex-shrink-0 mr-4 text-primary-300">
          <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
          </svg>
        </div>
        <div>
          <h3 className="font-medium text-primary-300 mb-1">Want to create another report?</h3>
          <p className="text-sm text-neutral-400 mb-3">Your purchase includes unlimited research reports. Generate as many as you need.</p>
          <button 
            onClick={onNewReport}
            className="inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md shadow-sm text-white bg-primary hover:bg-primary-600 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary transition-colors"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 mr-1.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
            </svg>
            New Research Report
          </button>
        </div>
      </div>
    </section>
  );
}
